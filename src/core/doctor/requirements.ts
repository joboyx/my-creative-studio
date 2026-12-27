import { join } from 'node:path';
import { FCPXML_DTD_ENV, FCPXML_DTD_NAME, fcpxmlDtdCandidates } from '../export/dtd.js';
import { findInstalledFile } from '../installed-file.js';
import { REMOTION_LICENCE, motionDir, motionStatus } from '../motion-cache.js';
import type { ToolEntry } from '../schema/registry.js';
import { studioHome } from '../settings/home.js';
import { VISION_SOURCE, visionHelperFile } from '../vision-helper.js';
import {
  BLENDER_INSTALL,
  MIN_BLENDER,
  blenderCandidates,
  blenderGpu,
  parseBlenderVersion,
} from './blender.js';
import type { InstallTarget } from './install.js';
import type { SystemProbe } from './probe.js';

/**
 * What a requirement is: a `program` the studio starts, a `model` file a tool downloads on first
 * use, or a `packages` cache that a command installs (Remotion).
 */
export type RequirementKind = 'program' | 'model' | 'packages';

/**
 * The lowest Node version the studio runs on.
 */
export const MIN_NODE = { major: 22, minor: 12 } as const;

/**
 * How the doctor finds a program and reads its version.
 */
export interface ProgramFind {
  /**
   * The command name on PATH, as the code starts it.
   */
  command: string;
  /**
   * The arguments that make it print its version.
   */
  versionArgs: readonly string[];
  /**
   * Reads the version from what the program printed; undefined when this is not the program.
   * The default takes the first `1.2.3` style number of the first line.
   */
  version?: (output: string) => string | undefined;
  /**
   * The paths to try in order, when it is not only the command on PATH: an environment
   * variable, an app bundle, the usual install folders. The code that starts the program uses
   * the same list.
   */
  candidates?: (platform: NodeJS.Platform, env: NodeJS.ProcessEnv, homedir: string) => string[];
}

/**
 * Where a model or package cache is, for the doctor to see whether it is downloaded.
 */
export interface CacheFind {
  /**
   * The download size, such as `about 150 MB`.
   */
  size: string;
  /**
   * The Python helper that downloads it on first use (`python/<file>`).
   */
  script: string;
  /**
   * The files or folders that hold it once it is downloaded; the first one is where it goes.
   */
  paths: (at: { env: NodeJS.ProcessEnv; homedir: string; home: string }) => string[];
}

/**
 * One thing outside the CLI that a tool or feature of the studio uses.
 */
export interface Requirement {
  /**
   * A stable id: the registry entries name it in `requires` and `optional`.
   */
  id: string;
  /**
   * The name a person reads.
   */
  label: string;
  /**
   * What it is.
   */
  kind: RequirementKind;
  /**
   * True when the studio does not work without it: the doctor fails (exit 1) when it is missing.
   */
  required: boolean;
  /**
   * What the studio uses it for.
   */
  purpose: string;
  /**
   * What happens without it, beyond the tools it disables.
   */
  without?: string;
  /**
   * The commands that use it besides the tools of the registry, such as `mycs share quick`.
   */
  features: readonly string[];
  /**
   * The install line per kind of machine; null when a command of the studio adds it or a tool
   * downloads it. A machine with no line has no use for it (swiftc on Windows and Linux).
   */
  install: Partial<Record<InstallTarget, string>> | null;
  /**
   * The oldest version the studio runs with; an older one is `too_old`.
   */
  min?: { major: number; minor: number };
  /**
   * How to find a program.
   */
  program?: ProgramFind;
  /**
   * Where a model cache is.
   */
  cache?: CacheFind;
  /**
   * A check of its own, for what is not a program on PATH or a file (the running Node, the
   * Remotion packages).
   */
  inspect?: (probe: SystemProbe) => RequirementResult;
  /**
   * A fact to show after the version when it is found (the GPU Blender renders on).
   */
  note?: (platform: NodeJS.Platform) => string;
}

/**
 * What the doctor found for a requirement: `found`; `missing`; `too_old` (found, older than
 * `min`); `on_first_use` for a model that is not downloaded yet, which its tool downloads.
 */
export type RequirementState = 'found' | 'missing' | 'too_old' | 'on_first_use';

/**
 * The result of one requirement check.
 */
export interface RequirementResult {
  /**
   * The state.
   */
  state: RequirementState;
  /**
   * The version found, or null.
   */
  version: string | null;
  /**
   * The path found (or where a cache goes), or null for a command found on PATH.
   */
  where: string | null;
  /**
   * More about the state, such as the missing packages.
   */
  detail?: string;
}

const NODE_INSTALL: Record<InstallTarget, string> = {
  macos: 'brew install node',
  windows: 'winget install --id OpenJS.NodeJS.LTS -e',
  debian: 'Install Node 22.12 or later from https://nodejs.org (apt often has an older one)',
  linux: 'Install Node 22.12 or later from https://nodejs.org or with your package manager',
};

const FFMPEG_INSTALL: Record<InstallTarget, string> = {
  macos: 'brew install ffmpeg',
  windows: 'winget install --id Gyan.FFmpeg -e',
  debian: 'sudo apt install ffmpeg',
  linux:
    'Install ffmpeg (it includes ffprobe) with your package manager: https://ffmpeg.org/download.html',
};

const UV_INSTALL: Record<InstallTarget, string> = {
  macos: 'brew install uv',
  windows: 'winget install --id astral-sh.uv -e',
  debian: 'curl -LsSf https://astral.sh/uv/install.sh | sh',
  linux: 'curl -LsSf https://astral.sh/uv/install.sh | sh',
};

/*
 * c2patool, the C2PA command-line tool of the Content Authenticity Initiative: Homebrew on macOS,
 * else a release binary or its Rust crate.
 */
const C2PATOOL_INSTALL: Record<InstallTarget, string> = {
  macos: 'brew install c2patool',
  windows:
    'Download c2patool from https://github.com/contentauth/c2pa-rs/releases and put it on PATH (or cargo install c2patool)',
  debian:
    'cargo install c2patool (or a release binary: https://github.com/contentauth/c2pa-rs/releases)',
  linux:
    'cargo install c2patool (or a release binary: https://github.com/contentauth/c2pa-rs/releases)',
};

const CLOUDFLARED_PAGE =
  'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/';

const FUNNEL_PAGE = 'https://tailscale.com/kb/1223/funnel';

/*
 * The Hugging Face cache that huggingface_hub downloads to: HF_HUB_CACHE, else HF_HOME/hub, else
 * the user cache folder (~/.cache on every platform).
 */
function huggingFaceHub(env: NodeJS.ProcessEnv, homedir: string): string {
  if (env['HF_HUB_CACHE']) return env['HF_HUB_CACHE'];
  if (env['HF_HOME']) return join(env['HF_HOME'], 'hub');
  return join(env['XDG_CACHE_HOME'] || join(homedir, '.cache'), 'huggingface', 'hub');
}

/*
 * The torch hub checkpoint folder that Demucs downloads to: TORCH_HOME, else the user cache
 * folder.
 */
function torchCheckpoints(env: NodeJS.ProcessEnv, homedir: string): string {
  const torch =
    env['TORCH_HOME'] || join(env['XDG_CACHE_HOME'] || join(homedir, '.cache'), 'torch');
  return join(torch, 'hub', 'checkpoints');
}

/*
 * The folder of the image models in the studio home (`imageModelsDir` in src/tools/image).
 */
function imageModels(home: string): string {
  return join(home, 'cache', 'image-models');
}

function atLeast(version: string, min: { major: number; minor: number }): boolean {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  return major > min.major || (major === min.major && minor >= min.minor);
}

/*
 * How to find the Swift compiler. `swift-driver version: 1.168.6 Apple Swift version 6.4.2 (…)`:
 * the Swift version.
 */
const SWIFTC_FIND: ProgramFind = {
  command: 'swiftc',
  versionArgs: ['--version'],
  version: (output) => /Swift version (\d+\.\d+(?:\.\d+)?)/.exec(output)?.[1],
};

/**
 * Every program, model cache and package cache that a tool or feature of the studio can use, in
 * the order the doctor shows them. A tool names the ones it needs in its registry entry
 * (`requires`, and `optional` for one it runs without, with less); `features` names the commands
 * outside the registry. `test/requirements.test.ts` fails when the code starts a program, or a
 * Python helper downloads a model, that is not in this list.
 */
export const REQUIREMENTS: readonly Requirement[] = [
  {
    id: 'node',
    label: 'Node.js',
    kind: 'program',
    required: true,
    purpose: `runs the CLI, the studio page and the event hooks (${MIN_NODE.major}.${MIN_NODE.minor} or later)`,
    features: ['every mycs command'],
    install: NODE_INSTALL,
    min: MIN_NODE,
    // The CLI runs on this Node, so its own version is the one that counts.
    inspect: (probe) => ({
      state: atLeast(probe.nodeVersion, MIN_NODE) ? 'found' : 'too_old',
      version: probe.nodeVersion,
      where: null,
    }),
  },
  {
    id: 'ffmpeg',
    label: 'ffmpeg',
    kind: 'program',
    required: true,
    purpose: 'decodes, measures and encodes video, audio and images',
    features: [],
    install: FFMPEG_INSTALL,
    program: { command: 'ffmpeg', versionArgs: ['-version'] },
  },
  {
    id: 'ffprobe',
    label: 'ffprobe',
    kind: 'program',
    required: true,
    purpose: 'reads the length, size and streams of media (it ships with ffmpeg)',
    features: [],
    install: FFMPEG_INSTALL,
    program: { command: 'ffprobe', versionArgs: ['-version'] },
  },
  {
    id: 'uv',
    label: 'uv',
    kind: 'program',
    required: false,
    purpose:
      'runs the Python helpers in their own environments (the first run of each downloads its packages)',
    without:
      'the face and lip-sync checks stay not_run, and there is no search for sound effects, memes and music',
    features: [],
    install: UV_INSTALL,
    program: { command: 'uv', versionArgs: ['--version'] },
  },
  {
    id: 'blender',
    label: 'Blender',
    kind: 'program',
    required: false,
    purpose: `builds and renders the 3D scenes headless (${MIN_BLENDER.major}.${MIN_BLENDER.minor} or later; the studio never installs it)`,
    features: [],
    install: BLENDER_INSTALL,
    program: {
      command: 'blender',
      versionArgs: ['--version'],
      version: parseBlenderVersion,
      candidates: blenderCandidates,
    },
    min: MIN_BLENDER,
    note: (platform) => blenderGpu(platform).text,
  },
  {
    id: 'c2patool',
    label: 'c2patool',
    kind: 'program',
    required: false,
    purpose: 'a C2PA content label on delivered video, audio and images',
    without: 'delivered files get no C2PA label and the skip is recorded',
    features: [],
    install: C2PATOOL_INSTALL,
    program: { command: 'c2patool', versionArgs: ['--version'] },
  },
  {
    id: 'cloudflared',
    label: 'cloudflared',
    kind: 'program',
    required: false,
    purpose: 'a Cloudflare quick tunnel (no account) for a public share link',
    features: ['mycs share quick'],
    install: {
      macos: 'brew install cloudflared',
      windows: 'winget install --id Cloudflare.cloudflared -e',
      debian: `Install the cloudflared package: ${CLOUDFLARED_PAGE}`,
      linux: `Install cloudflared: ${CLOUDFLARED_PAGE}`,
    },
    program: { command: 'cloudflared', versionArgs: ['--version'] },
  },
  {
    id: 'tailscale',
    label: 'Tailscale',
    kind: 'program',
    required: false,
    purpose: 'Tailscale Funnel for a public share link',
    features: ['mycs share quick --tunnel tailscale'],
    install: {
      macos: `brew install --cask tailscale-app, sign in, and allow Funnel for this device (${FUNNEL_PAGE})`,
      windows: `winget install --id Tailscale.Tailscale -e, sign in, and allow Funnel for this device (${FUNNEL_PAGE})`,
      debian: `curl -fsSL https://tailscale.com/install.sh | sh, sign in, and allow Funnel for this device (${FUNNEL_PAGE})`,
      linux: `curl -fsSL https://tailscale.com/install.sh | sh, sign in, and allow Funnel for this device (${FUNNEL_PAGE})`,
    },
    program: { command: 'tailscale', versionArgs: ['version'] },
  },
  {
    id: 'npm',
    label: 'npm',
    kind: 'program',
    required: false,
    purpose: 'installs Remotion into the motion cache (it ships with Node)',
    features: ['mycs motion install'],
    install: NODE_INSTALL,
    program: {
      command: 'npm',
      versionArgs: ['--version'],
      // npm is a .cmd script on Windows.
      candidates: (platform) => [platform === 'win32' ? 'npm.cmd' : 'npm'],
    },
  },
  {
    id: 'xmllint',
    label: 'xmllint',
    kind: 'program',
    required: false,
    purpose: "checks the FCPXML that mycs export writes against Apple's DTD",
    without: 'the fcpxml_dtd check of mycs export stays not_run',
    features: ['mycs export'],
    install: {
      macos: 'xmllint ships with macOS (/usr/bin/xmllint)',
      debian: 'sudo apt install libxml2-utils',
      linux: 'Install xmllint (libxml2) with your package manager',
    },
    program: {
      command: 'xmllint',
      versionArgs: ['--version'],
      // `xmllint: using libxml version 20913`: libxml2 2.9.13.
      version: (output) => {
        const match = /libxml version (\d+)(\d{2})(\d{2})\b/.exec(output);
        return match === null
          ? undefined
          : `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}`;
      },
    },
  },
  {
    id: 'fcpxml-dtd',
    label: `Apple FCPXML DTD (${FCPXML_DTD_NAME})`,
    kind: 'packages',
    required: false,
    purpose:
      "the definition mycs export checks its FCPXML against; it ships inside Final Cut Pro and iMovie (free on the Mac App Store), and the studio never ships Apple's file",
    without:
      'the fcpxml_dtd check of mycs export stays not_run (the OpenTimelineIO reader still checks the file)',
    features: ['mycs export'],
    install: null,
    inspect: (probe) => {
      const candidates = fcpxmlDtdCandidates(probe.env, probe.homedir);
      const found = candidates.find((file) => probe.exists(file));
      return found === undefined
        ? {
            state: 'missing',
            version: null,
            where: null,
            detail: `install iMovie or Final Cut Pro on a Mac, or set ${FCPXML_DTD_ENV} to a copy of ${FCPXML_DTD_NAME}`,
          }
        : { state: 'found', version: null, where: found };
    },
  },
  {
    id: 'opentimelineio',
    label: 'OpenTimelineIO (Python)',
    kind: 'packages',
    required: false,
    purpose:
      'reads the files mycs export writes, as an editor would (the .otio round trip and the FCPXML adapter); uv gets it on the first export (a few MB)',
    without: 'the otio_roundtrip and fcpxml_read checks of mycs export stay not_run',
    features: ['mycs export'],
    install: null,
    inspect: () => ({
      state: 'on_first_use',
      version: null,
      where: null,
      detail: 'uv downloads it on the first mycs export (needs uv)',
    }),
  },
  {
    id: 'swiftc',
    label: 'Swift compiler (swiftc)',
    kind: 'program',
    required: false,
    purpose:
      'compiles the Apple Vision subject finder of video.reframe once, on a Mac (it ships with the Xcode command line tools)',
    without: 'video.reframe finds subjects with OpenCV on the CPU',
    features: [],
    // Apple Vision runs on macOS only: no install line elsewhere.
    install: { macos: 'xcode-select --install' },
    program: SWIFTC_FIND,
    /*
     * Elsewhere the doctor does not start swiftc: a Swift toolchain on Linux has no Vision
     * module, and the first start of its compiler on a fresh machine can take many seconds.
     */
    inspect: (probe) =>
      probe.platform === 'darwin'
        ? findProgram(SWIFTC_FIND, undefined, probe)
        : {
            state: 'missing',
            version: null,
            where: null,
            detail: 'Apple Vision runs on macOS only; video.reframe uses OpenCV here',
          },
  },
  {
    id: 'vision-subjects',
    label: 'Apple Vision subject finder',
    kind: 'packages',
    required: false,
    purpose:
      'finds faces, people and the salient area for video.reframe on the Neural Engine; video.reframe compiles it once into the studio home with swiftc',
    without: 'video.reframe finds subjects with OpenCV on the CPU',
    features: [],
    install: null,
    inspect: (probe) => {
      if (probe.platform !== 'darwin') {
        return {
          state: 'missing',
          version: null,
          where: null,
          detail: 'Apple Vision runs on macOS only; video.reframe uses OpenCV here',
        };
      }
      const file = visionHelperFile(
        studioHome({ env: probe.env, platform: probe.platform, homedir: probe.homedir }),
        findInstalledFile(import.meta.url, VISION_SOURCE),
      );
      return probe.exists(file)
        ? { state: 'found', version: null, where: file }
        : {
            state: 'on_first_use',
            version: null,
            where: file,
            detail: 'video.reframe compiles it on its first run (a few seconds)',
          };
    },
  },
  {
    id: 'remotion',
    label: 'Remotion (motion)',
    kind: 'packages',
    required: false,
    purpose: 'motion from code; mycs motion install adds it once per machine (about 250 MB)',
    features: [],
    /*
     * No install line: mycs setup must not ask every user for an install that only motion work
     * needs. The line names mycs motion install instead.
     */
    install: null,
    inspect: (probe) => {
      const status = motionStatus(motionDir(probe.env));
      const missing = [...new Set([...status.missing.preview, ...status.missing.render])];
      return missing.length === 0
        ? { state: 'found', version: status.version, where: status.dir }
        : {
            state: 'missing',
            version: status.version,
            where: status.dir,
            detail: `missing ${missing.join(', ')}; mycs motion install adds it on demand (about 250 MB). ${REMOTION_LICENCE}`,
          };
    },
    note: () => REMOTION_LICENCE,
  },
  {
    id: 'whisper-small',
    label: 'Speech model (faster-whisper small)',
    kind: 'model',
    required: false,
    purpose:
      'the default speech-to-text model; --model picks another size, downloaded the same way',
    features: [],
    install: null,
    cache: {
      size: 'about 484 MB',
      script: 'transcribe.py',
      paths: ({ env, homedir }) => [
        join(huggingFaceHub(env, homedir), 'models--Systran--faster-whisper-small'),
      ],
    },
  },
  {
    id: 'whisper-turbo-mlx',
    label: 'Speech model on the Apple GPU (MLX Whisper large-v3-turbo)',
    kind: 'model',
    required: false,
    purpose:
      'the default speech-to-text model on Apple silicon (MLX on the GPU); --model picks another size, downloaded the same way',
    features: [],
    install: null,
    cache: {
      size: 'about 1.6 GB',
      script: 'transcribe.py',
      paths: ({ env, homedir }) => [
        join(huggingFaceHub(env, homedir), 'models--mlx-community--whisper-large-v3-turbo'),
      ],
    },
  },
  {
    id: 'clip-vit-b32',
    label: 'Frame search model (CLIP ViT-B/32)',
    kind: 'model',
    required: false,
    purpose: 'scores frames against what video.search looks for',
    features: [],
    install: null,
    cache: {
      size: 'about 150 MB',
      script: 'frame_search.py',
      paths: ({ env, homedir }) => [
        join(huggingFaceHub(env, homedir), 'models--Xenova--clip-vit-base-patch32'),
      ],
    },
  },
  {
    id: 'rembg-isnet',
    label: 'Cutout model (rembg isnet-general-use)',
    kind: 'model',
    required: false,
    purpose:
      'the default background removal model; --model picks another, downloaded the same way. On Apple silicon the first run also compiles it for Core ML into cache/image-models/coreml/ (about 340 MB, nothing downloaded)',
    features: [],
    install: null,
    cache: {
      size: 'about 180 MB',
      script: 'image_tools.py',
      paths: ({ home }) => [join(imageModels(home), 'isnet-general-use.onnx')],
    },
  },
  {
    id: 'real-esrgan',
    label: 'Upscale model (Real-ESRGAN General x4v3)',
    kind: 'model',
    required: false,
    purpose:
      'makes images larger; on Apple silicon the first run also compiles it for Core ML into cache/image-models/coreml/ (about 10 MB, nothing downloaded)',
    features: [],
    install: null,
    cache: {
      size: 'about 4.5 MB',
      script: 'image_tools.py',
      paths: ({ home }) => [
        join(imageModels(home), 'real-esrgan-general-x4v3', 'real_esrgan_general_x4v3-onnx-float'),
      ],
    },
  },
  {
    id: 'demucs-htdemucs',
    label: 'Stem model (Demucs htdemucs)',
    kind: 'model',
    required: false,
    purpose: 'the default stem separation model; --model htdemucs_ft downloads its own',
    features: [],
    install: null,
    cache: {
      size: 'about 80 MB',
      script: 'separate.py',
      paths: ({ env, homedir }) => [join(torchCheckpoints(env, homedir), '955717e8-8726e21a.th')],
    },
  },
];

/**
 * The commands the studio starts that are not requirements, with the reason: the doctor's own
 * machine facts and parts of the operating system.
 */
export const MACHINE_COMMANDS: Readonly<Record<string, string>> = {
  'nvidia-smi':
    'part of the NVIDIA driver: it only tells whether the machine has an NVIDIA GPU (the Model device line)',
  taskkill: 'part of Windows: it stops a helper and the processes it started',
  say: 'part of macOS: mycs bench speaks its speech-to-text sample with it',
  sysctl:
    'part of macOS: motion.render reads the performance core count with it, to size its concurrency',
};

/**
 * Returns the requirement with this id, or throws for an id that is not declared.
 */
export function requirement(id: string): Requirement {
  const found = REQUIREMENTS.find((item) => item.id === id);
  if (found === undefined) throw new Error(`no requirement ${id}`);
  return found;
}

/*
 * The first `1.2.3` style number of the first line; else the first line without the copyright
 * notice ffmpeg ends it with (a nightly ffmpeg prints `N-118000-g…`).
 */
function defaultVersion(output: string): string {
  const line =
    output
      .split('\n')
      .find((text) => text.trim() !== '')
      ?.trim() ?? '';
  return /(\d+\.\d+(?:\.\d+)*)/.exec(line)?.[1] ?? line.replace(/ Copyright.*$/, '');
}

function findProgram(
  find: ProgramFind,
  min: Requirement['min'],
  probe: SystemProbe,
): RequirementResult {
  const candidates = find.candidates?.(probe.platform, probe.env, probe.homedir) ?? [find.command];
  for (const path of candidates) {
    const result = probe.run(path, [...find.versionArgs]);
    if (result.code !== 0) continue;
    const output = result.stdout.trim() === '' ? (result.stderr ?? '') : result.stdout;
    const version = find.version === undefined ? defaultVersion(output) : find.version(output);
    if (version === undefined) continue;
    const where = path === find.command ? null : path;
    const old = min !== undefined && !atLeast(version, min);
    return { state: old ? 'too_old' : 'found', version, where };
  }
  return { state: 'missing', version: null, where: null };
}

/**
 * Checks one requirement on the machine of `probe`. It runs version commands and looks for
 * files only; it changes nothing.
 */
export function checkRequirement(
  item: Requirement,
  probe: SystemProbe,
  home: string,
): RequirementResult {
  if (item.inspect !== undefined) return item.inspect(probe);
  if (item.program !== undefined) return findProgram(item.program, item.min, probe);
  if (item.cache === undefined) throw new Error(`requirement ${item.id} has no way to check it`);
  const paths = item.cache.paths({ env: probe.env, homedir: probe.homedir, home });
  const there = paths.find((path) => probe.exists(path));
  return there === undefined
    ? { state: 'on_first_use', version: null, where: paths[0] ?? null }
    : { state: 'found', version: null, where: there };
}

/**
 * Checks the requirements with these ids, each once.
 */
export function checkRequirements(
  ids: Iterable<string>,
  probe: SystemProbe,
  home: string,
): Map<string, RequirementResult> {
  const results = new Map<string, RequirementResult>();
  for (const id of ids) {
    if (!results.has(id)) results.set(id, checkRequirement(requirement(id), probe, home));
  }
  return results;
}

/**
 * Whether a result lets a tool run: found, or a model its tool downloads on first use.
 */
export function met(result: RequirementResult | undefined): boolean {
  return result?.state === 'found' || result?.state === 'on_first_use';
}

/**
 * The requirements of a tool (`requires` in its registry entry) that are not met on this
 * machine. An `optional` one never makes a tool unready.
 */
export function unmet(
  entry: Pick<ToolEntry, 'requires'>,
  results: ReadonlyMap<string, RequirementResult>,
): string[] {
  return entry.requires.filter((id) => !met(results.get(id)));
}

/**
 * Who uses a requirement: the tools that need it, the tools that run without it with less, and
 * the commands outside the registry.
 */
export function usersOf(
  item: Requirement,
  tools: readonly Pick<ToolEntry, 'id' | 'requires' | 'optional'>[],
): { needed_by: string[]; optional_for: string[] } {
  return {
    needed_by: [
      ...tools.filter((tool) => tool.requires.includes(item.id)).map((tool) => tool.id),
      ...item.features,
    ],
    optional_for: tools
      .filter((tool) => (tool.optional ?? []).includes(item.id))
      .map((tool) => tool.id),
  };
}
