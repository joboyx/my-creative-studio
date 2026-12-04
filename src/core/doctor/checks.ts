import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { chooseH264, softwareForced } from '../accel.js';
import { TEST_CERTIFICATE_NOTICE } from '../c2pa.js';
import { DEVICE_NAMES, detectDevices, pickDevice } from '../devices.js';
import { PROVIDER_KEY_ENV } from '../provider-keys.js';
import type { ToolEntry } from '../schema/registry.js';
import { SETTINGS_FILE, SettingsError, loadSettings } from '../settings/load.js';
import { studioHome } from '../settings/home.js';
import type { LoadedSettingsResult } from '../settings/load.js';
import { type InstallTarget, installTarget } from './install.js';
import type { SystemProbe } from './probe.js';
import {
  REQUIREMENTS,
  type Requirement,
  type RequirementKind,
  type RequirementResult,
  type RequirementState,
  checkRequirement,
  usersOf,
} from './requirements.js';

export { type InstallTarget, installTarget } from './install.js';
export { MIN_NODE } from './requirements.js';

/**
 * The result of one doctor check: `ok`; `missing` for a required tool or file that is absent or
 * broken; `warn` for an optional one, or a fact worth a look.
 */
export type DoctorStatus = 'ok' | 'missing' | 'warn';

/**
 * The block a check is shown in: the required and the optional requirements, the models that
 * download on first use, the facts of this machine (encoders, GPU), and the studio's own files.
 */
export type DoctorGroup = 'required' | 'optional' | 'models' | 'machine' | 'studio';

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
  /**
   * The block the check is shown in; `studio` when not set.
   */
  group?: DoctorGroup;
  /**
   * For a check that adds detail to a requirement (the encoders of ffmpeg), that requirement's
   * id.
   */
  requirement?: string;
}

/**
 * The doctor check of one requirement (src/core/doctor/requirements.ts): the fields of every
 * check, and what it is, the version found, and who uses it.
 */
export interface RequirementCheck extends DoctorCheck {
  /**
   * A program, a model cache or a package cache.
   */
  kind: RequirementKind;
  /**
   * True when the studio does not work without it.
   */
  required: boolean;
  /**
   * What the doctor found: `found`, `missing`, `too_old`, or `on_first_use` for a model that is
   * not downloaded yet.
   */
  state: RequirementState;
  /**
   * The version found, or null.
   */
  version: string | null;
  /**
   * The tools (registry ids) and commands that do not run without it.
   */
  needed_by: string[];
  /**
   * The tools that run without it, with less.
   */
  optional_for: string[];
}

/**
 * The environment variables that hold provider keys.
 */
export const PROVIDER_KEY_VARS: readonly string[] = Object.values(PROVIDER_KEY_ENV);

/**
 * The hardware video encoders the doctor looks for in `ffmpeg -encoders`.
 */
export const HARDWARE_ENCODERS = ['videotoolbox', 'nvenc', 'qsv', 'amf'].flatMap((family) => [
  `h264_${family}`,
  `hevc_${family}`,
]);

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
  /**
   * The tool registry entries, which name the requirements each tool uses.
   */
  tools: readonly Pick<ToolEntry, 'id' | 'requires' | 'optional'>[];
  /**
   * True to write the result of a new encoder test to the studio home cache, as the first encode
   * would (`mycs setup`); `mycs doctor` leaves it false and changes nothing.
   */
  cacheEncoders?: boolean;
}

/**
 * Runs every doctor check and returns them in a fixed order: each requirement (required, then
 * optional, then the models), the facts of this machine, then the studio home and settings. It
 * reads files and runs `--version` style commands only (and the encoder and decoder tests, on
 * test patterns to nothing, when the studio home has no valid encoder cache); it changes nothing
 * but that cache with `cacheEncoders`, and never runs a command from the settings.
 */
export function runDoctor({
  probe,
  projectDir,
  tools,
  cacheEncoders = false,
}: DoctorOptions): DoctorCheck[] {
  const target = installTarget(probe.platform, probe.osRelease());
  const home = studioHome({ platform: probe.platform, env: probe.env, homedir: probe.homedir });
  const requirements = REQUIREMENTS.map((item) =>
    requirementCheck(item, checkRequirement(item, probe, home), {
      users: usersOf(item, tools),
      target,
      platform: probe.platform,
    }),
  );
  const hasFfmpeg = requirements.find((check) => check.id === 'ffmpeg')?.state === 'found';
  const settings = settingsCheck(home, projectDir);
  const loaded = settings.loaded?.settings;
  return [
    ...requirements,
    encodersCheck(probe, hasFfmpeg),
    videoEncoderCheck(probe, hasFfmpeg, home, loaded?.video_encoder, cacheEncoders),
    deviceCheck(probe),
    homeCheck(home),
    settings.check,
    hooksCheck(loaded === undefined ? undefined : Object.keys(loaded.hooks ?? {})),
    keysCheck(probe.env, loaded?.keys_command !== undefined, join(home, SETTINGS_FILE)),
    keysCommandCheck(loaded === undefined ? undefined : loaded.keys_command !== undefined),
    c2paSigningCheck(
      requirements.find((check) => check.id === 'c2patool')?.state === 'found',
      loaded,
      probe,
      join(home, SETTINGS_FILE),
    ),
  ];
}

/**
 * Which certificate signs the C2PA labels: the user's own (`c2pa_signing`, its files there) or
 * c2patool's test certificate. It names the setting and file paths only, never their content.
 */
function c2paSigningCheck(
  hasC2patool: boolean,
  loaded: LoadedSettingsResult['settings'] | undefined,
  probe: SystemProbe,
  homeFile: string,
): DoctorCheck {
  const base = {
    id: 'c2pa-signing',
    label: 'C2PA signing',
    need: 'optional: your own certificate for the C2PA labels (c2pa_signing)',
  };
  if (loaded === undefined) {
    return {
      ...base,
      status: 'warn',
      found: 'not checked: settings.json does not load',
      fix: null,
    };
  }
  if (!hasC2patool) {
    return { ...base, status: 'ok', found: 'no C2PA labels: c2patool is not installed', fix: null };
  }
  const signing = loaded.c2pa_signing;
  if (signing === undefined) {
    return {
      ...base,
      status: 'warn',
      found: TEST_CERTIFICATE_NOTICE,
      fix: `Set c2pa_signing with the absolute paths of your certificate (sign_cert) and key (private_key) in ${homeFile}`,
    };
  }
  const absent = [signing.sign_cert, signing.private_key].filter((path) => !probe.exists(path));
  if (absent.length > 0) {
    return {
      ...base,
      status: 'warn',
      found: `c2pa_signing names a file that is not there: ${absent.join(', ')}`,
      fix: `Fix the paths under c2pa_signing in ${homeFile}`,
    };
  }
  return { ...base, status: 'ok', found: `your own certificate: ${signing.sign_cert}`, fix: null };
}

/**
 * Builds the doctor check of one requirement from its result. A missing or too old requirement
 * is `missing` when it is required and `warn` when it is optional; its line names the tools and
 * commands it disables and the install line for this machine. A model not downloaded yet is
 * `ok`: its tool downloads it on first use.
 */
export function requirementCheck(
  item: Requirement,
  result: RequirementResult,
  context: {
    users: { needed_by: string[]; optional_for: string[] };
    target: InstallTarget;
    platform: NodeJS.Platform;
  },
): RequirementCheck {
  const { users } = context;
  const base = {
    id: item.id,
    label: item.label,
    need: `${item.required ? 'required' : 'optional'}: ${item.purpose}`,
    group: (item.kind === 'model'
      ? 'models'
      : item.required
        ? 'required'
        : 'optional') as DoctorGroup,
    kind: item.kind,
    required: item.required,
    state: result.state,
    version: result.version,
    ...users,
  };
  if (result.state === 'found' || result.state === 'on_first_use') {
    return { ...base, status: 'ok', found: foundText(item, result, context.platform), fix: null };
  }
  const head =
    result.state === 'too_old'
      ? `${result.version}${result.where === null ? '' : ` (${result.where})`}: too old, needs ${minText(item)}`
      : item.kind === 'packages'
        ? `not installed in ${result.where}`
        : 'not found';
  const less =
    users.optional_for.length === 0
      ? undefined
      : `${item.without ?? 'runs with less'} (${users.optional_for.join(', ')})`;
  const parts = [
    head,
    users.needed_by.length === 0 ? undefined : `disables ${shortList(users.needed_by)}`,
    less,
    result.detail,
  ].filter((part): part is string => part !== undefined);
  return {
    ...base,
    status: item.required ? 'missing' : 'warn',
    found: parts.join('; '),
    fix: item.install?.[context.target] ?? null,
  };
}

/*
 * Up to eight names, then how many more, so a line stays readable when ffmpeg disables most of
 * the tools; `needed_by` in the JSON has them all.
 */
function shortList(names: readonly string[]): string {
  const shown = 8;
  return names.length <= shown
    ? names.join(', ')
    : `${names.slice(0, shown).join(', ')} and ${names.length - shown} more (mycs doctor --json lists them)`;
}

function minText(item: Requirement): string {
  const { min } = item;
  return min === undefined ? 'a newer version' : `${min.major}.${min.minor} or later`;
}

function foundText(
  item: Requirement,
  result: RequirementResult,
  platform: NodeJS.Platform,
): string {
  if (result.state === 'on_first_use') {
    return `downloads on first use (${item.cache?.size ?? 'size unknown'})`;
  }
  if (item.kind === 'model') return `downloaded (${result.where})`;
  const note = item.note === undefined ? '' : `; ${item.note(platform)}`;
  if (item.kind === 'packages') {
    return `${result.version ?? 'found'} in ${result.where}${note}`;
  }
  const where = result.where === null ? '' : ` (${result.where})`;
  return `${result.version}${where}${note}`;
}

/**
 * Returns 1 when a required check is missing, else 0.
 */
export function doctorExitCode(checks: readonly DoctorCheck[]): number {
  return checks.some((check) => check.status === 'missing') ? 1 : 0;
}

const MARKS: Record<DoctorStatus, string> = { ok: '✓', missing: '✗', warn: '!' };

const GROUPS: readonly [DoctorGroup, string][] = [
  ['required', 'Required'],
  ['optional', 'Optional'],
  ['models', 'Models (each downloads once, on first use)'],
  ['machine', 'This machine'],
  ['studio', 'Studio'],
];

/**
 * Formats the checks for a person, in blocks (required, optional, models, this machine,
 * studio): one line per check, and the fix under each line that is not ok. A model that is not
 * downloaded yet gets `·` instead of `✓`.
 */
export function doctorLines(checks: readonly DoctorCheck[]): string[] {
  return GROUPS.flatMap(([group, title]) => {
    const inGroup = checks.filter((check) => (check.group ?? 'studio') === group);
    if (inGroup.length === 0) return [];
    return [`${title}:`, ...inGroup.flatMap(checkLines)];
  });
}

function checkLines(check: DoctorCheck): string[] {
  const pending = 'state' in check && check.state === 'on_first_use';
  const head = `${pending ? '·' : MARKS[check.status]} ${check.label}: ${check.found}`;
  if (check.status === 'ok') return [head];
  // A requirement line already names what it disables; other checks say what they need.
  const line = 'state' in check ? head : `${head} (need: ${check.need})`;
  return check.fix === null ? [line] : [line, `    fix: ${check.fix}`];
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
    group: 'machine',
    requirement: 'demucs-htdemucs',
  };
}

/*
 * The encoder every video encode uses: the hardware encoder that passed its one-frame test
 * encode (read from the cache in the studio home, or tested now and cached only with `cache`),
 * else libx264 with the reason.
 */
function videoEncoderCheck(
  probe: SystemProbe,
  hasFfmpeg: boolean,
  home: string,
  setting: 'auto' | 'software' | undefined,
  cache: boolean,
): DoctorCheck {
  const base = {
    id: 'video-encoder',
    label: 'Video encoder',
    need: 'optional: a hardware H.264 encoder that passes a test encode (faster renders)',
    group: 'machine' as const,
    requirement: 'ffmpeg',
  };
  if (!hasFfmpeg) {
    return { ...base, status: 'warn', found: 'not checked: ffmpeg not found', fix: null };
  }
  const chosen = chooseH264({
    home,
    setting,
    env: probe.env,
    platform: probe.platform,
    arch: probe.arch,
    run: (command, args) => probe.run(command, args),
    readOnly: !cache,
  });
  if (chosen.reason === undefined) {
    return { ...base, status: 'ok', found: `${chosen.name} (its test encode works)`, fix: null };
  }
  const forced = softwareForced(setting, probe.env) !== undefined;
  return {
    ...base,
    status: forced ? 'ok' : 'warn',
    found: `libx264 (software): ${chosen.reason}`,
    fix: forced
      ? null
      : 'update the GPU driver or ffmpeg, then delete the cache file cache/video-encoders.json in the studio home',
  };
}

function encodersCheck(probe: SystemProbe, hasFfmpeg: boolean): DoctorCheck {
  const base = {
    id: 'hardware-encoders',
    label: 'Hardware encoders',
    need: 'optional: faster renders (listed is not enough; see Video encoder for the tested one)',
    fix: null,
    group: 'machine' as const,
    requirement: 'ffmpeg',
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
