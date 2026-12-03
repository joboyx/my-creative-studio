// Adapted from OpenMontage lib/render_profile.py (AGPL-3.0); modified: hardware encoder families
// beyond VideoToolbox, a one-frame test encode per encoder, a per-machine cache in the studio
// home, and one set of encode arguments for every tool.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';

/**
 * The environment variable that turns hardware video encode off: `0` makes every encode use
 * the software encoder (libx264), like the setting `"video_encoder": "software"`.
 */
export const HW_VIDEO_ENV = 'MYCS_HW_VIDEO';

/**
 * The hardware encoder families, by their ffmpeg encoder suffix: VideoToolbox (macOS), NVENC
 * (NVIDIA), Quick Sync (Intel), AMF (AMD) and VA-API (Linux).
 */
export const HW_FAMILIES = ['videotoolbox', 'nvenc', 'qsv', 'amf', 'vaapi'] as const;

/**
 * A hardware encoder family.
 */
export type HwFamily = (typeof HW_FAMILIES)[number];

/**
 * The families tried on each platform, in order: the first one whose test encode works is
 * used. VideoToolbox counts on Apple Silicon only (its constant-quality mode `-q:v`, which the
 * studio uses, does not exist on Intel Macs).
 */
export function familiesFor(platform: NodeJS.Platform, arch: string): HwFamily[] {
  if (platform === 'darwin') return arch === 'arm64' ? ['videotoolbox'] : [];
  if (platform === 'win32') return ['nvenc', 'qsv', 'amf'];
  return ['nvenc', 'qsv', 'vaapi', 'amf'];
}

/**
 * The VA-API render device the `vaapi` family opens.
 */
export const VAAPI_DEVICE = '/dev/dri/renderD128';

/**
 * The quality of an encode, in libx264 CRF terms (lower is better), and an optional bit rate
 * cap in kbit/s.
 */
export interface VideoTarget {
  /**
   * The libx264 constant rate factor.
   */
  crf: number;
  /**
   * The highest bit rate in kbit/s, or undefined for none.
   */
  maxKbps?: number;
}

/**
 * The ffmpeg arguments of one video encode: `input` goes before the first `-i`, `filter` (when
 * set) ends the video filter chain (VA-API uploads the frames to the device), and `output` holds
 * the codec options.
 */
export interface EncodeArgs {
  input: string[];
  filter?: string;
  output: string[];
}

/*
 * libx264 CRF -> h264_videotoolbox -q:v of equal or better VMAF, as (crf, q) points sorted by
 * CRF, measured on two 8 s samples (1080x1920 60 fps gameplay with a face camera; 1920x1080
 * 30 fps motion graphics) on Apple Silicon with ffmpeg 9.0.2 (the OpenMontage render profile
 * notes). At equal VMAF the VideoToolbox file is about 1.7 to 2.9 times larger.
 */
const CRF_TO_VT_Q: readonly (readonly [number, number])[] = [
  [12, 90],
  [16, 85],
  [18, 80],
  [20, 75],
  [23, 70],
  [28, 55],
];

/**
 * Maps a libx264 CRF to the VideoToolbox H.264 `-q:v` of equal quality: linear between the
 * measured points, the nearest end point outside them.
 */
export function videotoolboxQuality(crf: number): number {
  const first = CRF_TO_VT_Q[0] as readonly [number, number];
  if (crf <= first[0]) return first[1];
  for (let index = 1; index < CRF_TO_VT_Q.length; index++) {
    const [loCrf, loQ] = CRF_TO_VT_Q[index - 1] as readonly [number, number];
    const [hiCrf, hiQ] = CRF_TO_VT_Q[index] as readonly [number, number];
    if (crf <= hiCrf) return Math.round(loQ + ((hiQ - loQ) * (crf - loCrf)) / (hiCrf - loCrf));
  }
  return (CRF_TO_VT_Q.at(-1) as readonly [number, number])[1];
}

/**
 * The ffmpeg arguments of a video encode with `encoder` (an ffmpeg encoder name such as
 * `h264_videotoolbox` or `hevc_nvenc`; anything else is libx264) at the quality of `target`.
 * Each hardware family gets its constant-quality mode: VideoToolbox `-q:v` (mapped from the CRF
 * by measurement), NVENC `-cq`, Quick Sync `-global_quality`, AMF `-qvbr_quality_level` and
 * VA-API `-qp` at the CRF value (their scales follow the CRF scale; only the VideoToolbox map is
 * measured). H.264 gets the high profile.
 */
export function videoEncodeArgs(encoder: string, target: VideoTarget): EncodeArgs {
  const cap =
    target.maxKbps === undefined
      ? []
      : ['-maxrate', `${target.maxKbps}k`, '-bufsize', `${target.maxKbps * 2}k`];
  const crf = String(target.crf);
  const [codec = '', family = ''] = encoder.split('_');
  const high = codec === 'hevc' ? [] : ['-profile:v', 'high'];
  switch (HW_FAMILIES.includes(family as HwFamily) ? family : 'software') {
    case 'videotoolbox':
      return {
        input: [],
        output: [
          '-c:v',
          encoder,
          '-q:v',
          String(videotoolboxQuality(target.crf)),
          ...cap,
          ...high,
          '-pix_fmt',
          'yuv420p',
        ],
      };
    case 'nvenc':
      return {
        input: [],
        output: [
          '-c:v',
          encoder,
          '-preset',
          'p5',
          '-rc',
          'vbr',
          '-cq',
          crf,
          '-b:v',
          '0',
          ...cap,
          ...high,
          '-pix_fmt',
          'yuv420p',
        ],
      };
    case 'qsv':
      return {
        input: [],
        output: ['-c:v', encoder, '-global_quality', crf, ...cap, ...high, '-pix_fmt', 'nv12'],
      };
    case 'amf':
      return {
        input: [],
        output: [
          '-c:v',
          encoder,
          '-rc',
          'qvbr',
          '-qvbr_quality_level',
          crf,
          ...cap,
          ...high,
          '-pix_fmt',
          'nv12',
        ],
      };
    case 'vaapi':
      return {
        input: ['-vaapi_device', VAAPI_DEVICE],
        filter: 'format=nv12,hwupload',
        output: ['-c:v', encoder, '-qp', crf, ...cap, ...high],
      };
    default:
      return {
        input: [],
        output: [
          '-c:v',
          'libx264',
          '-preset',
          'medium',
          '-crf',
          crf,
          ...cap,
          ...high,
          '-pix_fmt',
          'yuv420p',
        ],
      };
  }
}

/**
 * Adds the `filter` of encode arguments to the end of a `-vf` chain.
 */
export function withEncodeFilter(chain: string, args: EncodeArgs): string {
  return args.filter === undefined ? chain : `${chain},${args.filter}`;
}

/**
 * The result of a command the detection runs.
 */
export interface CommandResult {
  /**
   * The exit code, or null when the command did not start or was killed.
   */
  code: number | null;
  /**
   * What it wrote to stdout.
   */
  stdout: string;
  /**
   * What it wrote to stderr, when known.
   */
  stderr?: string;
}

/**
 * Runs a command with no shell. Tests pass a fake one.
 */
export type CommandRunner = (command: string, args: string[]) => CommandResult;

/**
 * Runs a command on this machine, for at most 30 seconds.
 */
export const runCommand: CommandRunner = (command, args) => {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 30_000 });
  return { code: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
};

/**
 * One test encode the detection ran.
 */
const tried = z.object({ encoder: z.string(), ok: z.boolean(), error: z.string().optional() });

/**
 * What the detection found on one machine: the ffmpeg version line it tested with, the platform
 * and CPU type, the H.264 and HEVC hardware encoders that passed a test encode (null for none),
 * and each test encode.
 */
export const videoEncoders = z.object({
  ffmpeg: z.string(),
  platform: z.string(),
  arch: z.string(),
  checked_at: z.string(),
  h264: z.string().nullable(),
  hevc: z.string().nullable(),
  tried: z.array(tried),
});

/**
 * What the detection found on one machine (see `videoEncoders`).
 */
export type VideoEncoders = z.infer<typeof videoEncoders>;

/**
 * The cache file of the detection, in the studio home.
 */
export function encodersCacheFile(home: string): string {
  return join(home, 'cache', 'video-encoders.json');
}

/**
 * The listed encoders of one family that the detection tests, H.264 first.
 */
function listedEncoders(listing: string, family: HwFamily): string[] {
  return ['h264', 'hevc']
    .map((codec) => `${codec}_${family}`)
    .filter((name) => new RegExp(`^\\s*V\\S*\\s+${name}\\s`, 'm').test(listing));
}

/**
 * Encodes one frame with `encoder` to nothing, with the arguments the tools use: ffmpeg lists
 * encoders that the hardware or its driver may not support, and only a real encode tells.
 */
function testEncode(run: CommandRunner, encoder: string): { ok: boolean; error?: string } {
  const args = videoEncodeArgs(encoder, { crf: 23 });
  const filter = withEncodeFilter('format=yuv420p', args);
  const result = run('ffmpeg', [
    '-hide_banner',
    '-v',
    'error',
    ...args.input,
    '-f',
    'lavfi',
    '-i',
    'color=c=gray:s=256x256:r=30',
    '-frames:v',
    '1',
    '-vf',
    filter,
    ...args.output,
    '-f',
    'null',
    '-',
  ]);
  if (result.code === 0) return { ok: true };
  const reason = (result.stderr ?? '').trim().split('\n').at(-1) ?? '';
  return { ok: false, error: reason === '' ? `exit ${String(result.code)}` : reason };
}

/**
 * Finds the hardware encoders of this machine: for each family of the platform (see
 * `familiesFor`) that `ffmpeg -encoders` lists, a one-frame test encode with the tools'
 * arguments. The first family whose H.264 encoder passes gives `h264`; the first HEVC encoder
 * that passes gives `hevc`.
 */
export function detectEncoders(
  run: CommandRunner,
  platform: NodeJS.Platform,
  arch: string,
  now: Date = new Date(),
): VideoEncoders {
  const version = run('ffmpeg', ['-hide_banner', '-version']);
  const ffmpeg = version.code === 0 ? (version.stdout.split('\n')[0]?.trim() ?? '') : '';
  const found: VideoEncoders = {
    ffmpeg,
    platform,
    arch,
    checked_at: now.toISOString(),
    h264: null,
    hevc: null,
    tried: [],
  };
  if (ffmpeg === '') return found;
  const listing = run('ffmpeg', ['-hide_banner', '-encoders']).stdout;
  for (const family of familiesFor(platform, arch)) {
    for (const encoder of listedEncoders(listing, family)) {
      const codec = encoder.startsWith('h264_') ? 'h264' : 'hevc';
      if (found[codec] !== null) continue;
      const result = testEncode(run, encoder);
      found.tried.push({ encoder, ...result });
      if (result.ok) found[codec] = encoder;
    }
  }
  return found;
}

/**
 * Where the encoder choice comes from: the studio home (for the cache), the settings value
 * `video_encoder`, the environment and the machine. Each defaults to this process.
 */
export interface EncoderOptions {
  home: string;
  setting?: 'auto' | 'software' | undefined;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  arch?: string;
  run?: CommandRunner;
  /**
   * True to read a valid cache but never write one (the doctor changes nothing).
   */
  readOnly?: boolean;
}

/**
 * The encoders of this machine: the cache in the studio home when it was made with the same
 * ffmpeg on the same platform and CPU type, else a new detection, which is then cached.
 */
export function machineEncoders(options: EncoderOptions): VideoEncoders {
  const run = options.run ?? runCommand;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const file = encodersCacheFile(options.home);
  const version = run('ffmpeg', ['-hide_banner', '-version']);
  const ffmpeg = version.code === 0 ? (version.stdout.split('\n')[0]?.trim() ?? '') : '';
  if (existsSync(file)) {
    const cached = videoEncoders.safeParse(JSON.parse(readFileSync(file, 'utf8')));
    if (
      cached.success &&
      cached.data.ffmpeg === ffmpeg &&
      cached.data.platform === platform &&
      cached.data.arch === arch
    ) {
      return cached.data;
    }
  }
  const found = detectEncoders(run, platform, arch);
  if (options.readOnly !== true && found.ffmpeg !== '') {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(found, null, 2)}\n`);
  }
  return found;
}

/**
 * Why encodes use software on this machine, or undefined when hardware is allowed: the
 * environment (`MYCS_HW_VIDEO=0`) or the setting (`"video_encoder": "software"`).
 */
export function softwareForced(
  setting: EncoderOptions['setting'],
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (env[HW_VIDEO_ENV] === '0') return `${HW_VIDEO_ENV}=0 is set`;
  if (setting === 'software') return 'the setting video_encoder is software';
  return undefined;
}

/**
 * The H.264 encoder every video encode of the studio uses on this machine: the tested hardware
 * encoder, else libx264 (with the reason).
 */
export function chooseH264(options: EncoderOptions): { name: string; reason?: string } {
  const forced = softwareForced(options.setting, options.env);
  if (forced !== undefined) return { name: 'libx264', reason: forced };
  const found = machineEncoders(options);
  if (found.h264 !== null) return { name: found.h264 };
  const failed = found.tried.filter((test) => !test.ok).map((test) => test.encoder);
  return {
    name: 'libx264',
    reason:
      failed.length > 0
        ? `the hardware encoders failed their test encode: ${failed.join(', ')}`
        : 'no hardware H.264 encoder on this machine',
  };
}
