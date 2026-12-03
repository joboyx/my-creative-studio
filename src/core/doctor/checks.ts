import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEVICE_NAMES, detectDevices, pickDevice } from '../devices.js';
import { PROVIDER_KEY_ENV } from '../provider-keys.js';
import { SETTINGS_FILE, SettingsError, loadSettings } from '../settings/load.js';
import { studioHome } from '../settings/home.js';
import type { LoadedSettingsResult } from '../settings/load.js';
import { blenderCheck, locateBlender } from './blender.js';
import type { SystemProbe } from './probe.js';

/**
 * The result of one doctor check: `ok`; `missing` for a required tool or file that is absent or
 * broken; `warn` for an optional one, or a fact worth a look.
 */
export type DoctorStatus = 'ok' | 'missing' | 'warn';

/**
 * One doctor check.
 */
export interface DoctorCheck {
  /**
   * A stable id for scripts, for example `ffmpeg`.
   */
  id: string;
  /**
   * The name a person reads.
   */
  label: string;
  /**
   * The result.
   */
  status: DoctorStatus;
  /**
   * What the check found. It never holds a key value or a command from the settings.
   */
  found: string;
  /**
   * What the studio needs.
   */
  need: string;
  /**
   * How to fix it on this machine, or null when there is nothing to fix.
   */
  fix: string | null;
}

/**
 * The environment variables that hold provider keys.
 */
export const PROVIDER_KEY_VARS: readonly string[] = Object.values(PROVIDER_KEY_ENV);

/**
 * The lowest Node version the studio runs on.
 */
export const MIN_NODE = { major: 22, minor: 12 } as const;

/**
 * The hardware video encoders the doctor looks for in `ffmpeg -encoders`.
 */
export const HARDWARE_ENCODERS = ['videotoolbox', 'nvenc', 'qsv', 'amf'].flatMap((family) => [
  `h264_${family}`,
  `hevc_${family}`,
]);

/**
 * The kind of machine an install hint is for. `linux` is any system with no more specific hint.
 */
export type InstallTarget = 'macos' | 'windows' | 'debian' | 'linux';

/**
 * Picks the install hints for a platform. On Linux, `/etc/os-release` decides: an `ID` or
 * `ID_LIKE` of `debian` or `ubuntu` gets apt commands.
 */
export function installTarget(platform: NodeJS.Platform, osRelease: string | null): InstallTarget {
  if (platform === 'darwin') return 'macos';
  if (platform === 'win32') return 'windows';
  const ids = ['ID', 'ID_LIKE'].flatMap((key) => osReleaseValue(osRelease, key).split(' '));
  return ids.some((id) => id === 'debian' || id === 'ubuntu') ? 'debian' : 'linux';
}

function osReleaseValue(text: string | null, key: string): string {
  const match = text?.match(new RegExp(`^${key}=(.*)$`, 'm'));
  return match?.[1]?.trim().replace(/^["']|["']$/g, '') ?? '';
}

const INSTALL: Record<'node' | 'ffmpeg' | 'uv', Record<InstallTarget, string>> = {
  node: {
    macos: 'brew install node',
    windows: 'winget install --id OpenJS.NodeJS.LTS -e',
    debian: 'Install Node 22.12 or later from https://nodejs.org (apt often has an older one)',
    linux: 'Install Node 22.12 or later from https://nodejs.org or with your package manager',
  },
  ffmpeg: {
    macos: 'brew install ffmpeg',
    windows: 'winget install --id Gyan.FFmpeg -e',
    debian: 'sudo apt install ffmpeg',
    linux:
      'Install ffmpeg (it includes ffprobe) with your package manager: https://ffmpeg.org/download.html',
  },
  uv: {
    macos: 'brew install uv',
    windows: 'winget install --id astral-sh.uv -e',
    debian: 'curl -LsSf https://astral.sh/uv/install.sh | sh',
    linux: 'curl -LsSf https://astral.sh/uv/install.sh | sh',
  },
};

/**
 * Where the doctor looks.
 */
export interface DoctorOptions {
  /**
   * The machine facts.
   */
  probe: SystemProbe;
  /**
   * The project folder, for the project settings layer.
   */
  projectDir: string;
}

/**
 * Runs every doctor check and returns them in a fixed order. It reads files and runs `--version`
 * style commands only; it changes nothing and never runs a command from the settings.
 */
export function runDoctor({ probe, projectDir }: DoctorOptions): DoctorCheck[] {
  const target = installTarget(probe.platform, probe.osRelease());
  const home = studioHome({ platform: probe.platform, env: probe.env, homedir: probe.homedir });
  const ffmpeg = toolCheck(probe, 'ffmpeg', 'on PATH', INSTALL.ffmpeg[target]);
  const settings = settingsCheck(home, projectDir);
  const loaded = settings.loaded?.settings;
  return [
    nodeCheck(probe.nodeVersion, INSTALL.node[target]),
    ffmpeg,
    toolCheck(probe, 'ffprobe', 'on PATH (it ships with ffmpeg)', INSTALL.ffmpeg[target]),
    optional(toolCheck(probe, 'uv', 'on PATH, for Python tools (optional)', INSTALL.uv[target])),
    blenderCheck(
      locateBlender(probe.run, probe.platform, probe.env, probe.homedir),
      target,
      probe.platform,
    ),
    encodersCheck(probe, ffmpeg.status === 'ok'),
    deviceCheck(probe),
    homeCheck(home),
    settings.check,
    hooksCheck(loaded === undefined ? undefined : Object.keys(loaded.hooks ?? {})),
    keysCheck(probe.env, loaded?.keys_command !== undefined, join(home, SETTINGS_FILE)),
    keysCommandCheck(loaded === undefined ? undefined : loaded.keys_command !== undefined),
  ];
}

/**
 * Returns 1 when a required check is missing, else 0.
 */
export function doctorExitCode(checks: readonly DoctorCheck[]): number {
  return checks.some((check) => check.status === 'missing') ? 1 : 0;
}

const MARKS: Record<DoctorStatus, string> = { ok: '✓', missing: '✗', warn: '!' };

/**
 * Formats the checks for a person: one line per check, and the fix under each line that is not ok.
 */
export function doctorLines(checks: readonly DoctorCheck[]): string[] {
  return checks.flatMap((check) => {
    const head = `${MARKS[check.status]} ${check.label}: ${check.found}`;
    if (check.status === 'ok') return [head];
    const line = `${head} (need: ${check.need})`;
    return check.fix === null ? [line] : [line, `    fix: ${check.fix}`];
  });
}

/*
 * The device the model tools (audio.separate) pick with `--device auto`: a GPU when the machine
 * has one, else the CPU, which works but is slower. Information only: it never fails the doctor.
 */
function deviceCheck(probe: SystemProbe): DoctorCheck {
  const available = detectDevices(probe);
  const { device } = pickDevice(available, 'auto');
  return {
    id: 'device',
    label: 'Model device',
    status: 'ok',
    found:
      device === 'cpu'
        ? 'CPU only: no NVIDIA or Apple GPU found, so stem separation runs on the CPU (slower)'
        : `${DEVICE_NAMES[device]}, for stem separation (found: ${available.join(', ')})`,
    need: 'a GPU is optional',
    fix: null,
  };
}

function nodeCheck(version: string, fix: string): DoctorCheck {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  const ok = major > MIN_NODE.major || (major === MIN_NODE.major && minor >= MIN_NODE.minor);
  return {
    id: 'node',
    label: 'Node.js',
    status: ok ? 'ok' : 'missing',
    found: `v${version}`,
    need: `${MIN_NODE.major}.${MIN_NODE.minor} or later`,
    fix: ok ? null : fix,
  };
}

/*
 * ffmpeg and ffprobe print their version for `-version`; uv for `--version`. The first stdout
 * line is the version line; ffmpeg's ends with a long copyright notice, which is cut.
 */
function toolCheck(
  probe: SystemProbe,
  command: 'ffmpeg' | 'ffprobe' | 'uv',
  need: string,
  fix: string,
): DoctorCheck {
  const result = probe.run(command, [command === 'uv' ? '--version' : '-version']);
  const line =
    result.stdout
      .split('\n')[0]
      ?.replace(/ Copyright.*$/, '')
      .trim() ?? '';
  const ok = result.code === 0;
  return {
    id: command,
    label: command,
    status: ok ? 'ok' : 'missing',
    found: ok ? line : 'not found on PATH',
    need,
    fix: ok ? null : fix,
  };
}

function optional(check: DoctorCheck): DoctorCheck {
  return check.status === 'missing' ? { ...check, status: 'warn' } : check;
}

function encodersCheck(probe: SystemProbe, hasFfmpeg: boolean): DoctorCheck {
  const base = {
    id: 'hardware-encoders',
    label: 'Hardware encoders',
    need: 'optional: faster renders',
    fix: null,
  };
  if (!hasFfmpeg) return { ...base, status: 'warn', found: 'not checked: ffmpeg not found' };
  const listed = probe.run('ffmpeg', ['-hide_banner', '-encoders']).stdout;
  const found = HARDWARE_ENCODERS.filter((name) =>
    new RegExp(`^\\s*V\\S*\\s+${name}\\s`, 'm').test(listed),
  );
  return {
    ...base,
    status: 'ok',
    found:
      found.length === 0
        ? 'none listed by ffmpeg: software encoding only'
        : `listed by ffmpeg: ${found.join(', ')}`,
  };
}

function homeCheck(home: string): DoctorCheck {
  const exists = existsSync(home);
  return {
    id: 'home',
    label: 'Studio home',
    status: exists ? 'ok' : 'warn',
    found: exists ? home : `${home} (not created yet)`,
    need: 'a folder for settings.json and drop-ins',
    fix: exists ? null : 'mycs setup',
  };
}

function settingsCheck(
  home: string,
  projectDir: string,
): { check: DoctorCheck; loaded?: LoadedSettingsResult } {
  const base = {
    id: 'settings',
    label: 'Settings',
    need: 'settings.json files that match schemas/settings.schema.json',
  };
  let loaded: LoadedSettingsResult;
  try {
    loaded = loadSettings({ projectDir, home });
  } catch (error) {
    // A broken settings file is a doctor finding, not a doctor crash.
    if (!(error instanceof SettingsError)) throw error;
    const fix = `Fix ${error.file}, or move it away and run mycs setup`;
    return { check: { ...base, status: 'missing', found: error.message, fix } };
  }
  const files = loaded.sources.flatMap((source) =>
    source.path === undefined ? [] : [source.path],
  );
  const read = files.length === 0 ? 'no settings.json: shipped defaults apply' : files.join(', ');
  if (loaded.warnings.length > 0) {
    const warnings = loaded.warnings.map((warning) => `${warning.file}: ${warning.message}`);
    return {
      loaded,
      check: {
        ...base,
        status: 'warn',
        found: `${read}; ${warnings.join('; ')}`,
        fix: 'Move these keys to the home settings.json, or remove them from the project file',
      },
    };
  }
  const homeFile = join(home, SETTINGS_FILE);
  const hasHome = files.includes(homeFile);
  return {
    loaded,
    check: {
      ...base,
      status: hasHome ? 'ok' : 'warn',
      found: read,
      fix: hasHome ? null : 'mycs setup',
    },
  };
}

function hooksCheck(keys: string[] | undefined): DoctorCheck {
  const base = { id: 'hooks', label: 'Event hooks', need: 'optional', fix: null };
  if (keys === undefined) {
    return { ...base, status: 'warn', found: 'not checked: settings.json does not load' };
  }
  // Only the event keys: a hook command can hold a path or a token, so it is never printed.
  const found = keys.length === 0 ? 'none' : `${keys.length} (${keys.join(', ')})`;
  return { ...base, status: 'ok', found };
}

function keysCheck(env: NodeJS.ProcessEnv, hasKeysCommand: boolean, homeFile: string): DoctorCheck {
  // Only the names: a key value never leaves this function.
  const set = PROVIDER_KEY_VARS.filter((name) => (env[name] ?? '') !== '');
  const unset = PROVIDER_KEY_VARS.filter((name) => !set.includes(name));
  const parts = [
    set.length === 0 ? null : `set: ${set.join(', ')}`,
    unset.length === 0 ? null : `unset: ${unset.join(', ')}`,
  ].filter((part) => part !== null);
  const ok = set.length > 0 || hasKeysCommand;
  return {
    id: 'provider-keys',
    label: 'Provider keys',
    status: ok ? 'ok' : 'warn',
    found: parts.join('; '),
    need: 'a key for each paid provider you use (a provider with no key does not show)',
    fix: ok ? null : `Set a provider key in the environment, or set keys_command in ${homeFile}`,
  };
}

function keysCommandCheck(configured: boolean | undefined): DoctorCheck {
  const base = { id: 'keys-command', label: 'keys_command', need: 'optional', fix: null };
  if (configured === undefined) {
    return { ...base, status: 'warn', found: 'not checked: settings.json does not load' };
  }
  return { ...base, status: 'ok', found: configured ? 'configured' : 'not configured' };
}
