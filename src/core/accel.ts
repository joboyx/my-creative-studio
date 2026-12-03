// Adapted from OpenMontage lib/render_profile.py (AGPL-3.0); modified: hardware encoder families
// beyond VideoToolbox, a one-frame test encode per encoder, a per-machine cache in the studio
// home, and one set of encode arguments for every tool.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
export function videoEncodeArgs(
  encoder: string,
  target: VideoTarget,
  gpuFrames = false,
): EncodeArgs {
  const cap =
    target.maxKbps === undefined
      ? []
      : ['-maxrate', `${target.maxKbps}k`, '-bufsize', `${target.maxKbps * 2}k`];
  const crf = String(target.crf);
  const [codec = '', family = ''] = encoder.split('_');
  if (codec === 'prores') return proresArgs(encoder, gpuFrames);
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
          // Frames that stay on the GPU are already in the encoder's format.
          ...(gpuFrames ? [] : ['-pix_fmt', 'yuv420p']),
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
 * The ProRes encoder of an intermediate file: the VideoToolbox ProRes engine, else ffmpeg's own
 * `prores_ks`. Both write ProRes 422 (the `standard` profile), 10-bit 4:2:2, in a `.mov`.
 */
export const PRORES_ENCODERS = ['prores_videotoolbox', 'prores_ks'] as const;

/**
 * The ffmpeg arguments of a ProRes 422 encode. `prores_videotoolbox` takes GPU frames as they
 * come; frames in system memory go in as 10-bit 4:2:2 (`p210le`): fed 8-bit `yuv420p`, it
 * measured SSIM Y 0.972 against its source, fed `p210le` 0.99996 (ffmpeg 9.0.2, Apple M5 Pro).
 * `prores_ks` needs 10-bit 4:2:2 too.
 */
function proresArgs(encoder: string, gpuFrames: boolean): EncodeArgs {
  if (encoder === 'prores_videotoolbox') {
    return {
      input: [],
      output: [
        '-c:v',
        encoder,
        '-profile:v',
        'standard',
        ...(gpuFrames ? [] : ['-pix_fmt', 'p210le']),
      ],
    };
  }
  return {
    input: [],
    output: ['-c:v', encoder, '-profile:v', '2', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le'],
  };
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
 * What the decode detection found: the hardware decoder (`-hwaccel` name) when one decoded a test
 * file into GPU frames, the source codecs it decoded that way, the GPU filters that passed a test
 * on those frames (`scale_vt`, `transpose_vt`), and each test with its error.
 */
export const hardwareDecode = z.object({
  hwaccel: z.string().nullable(),
  codecs: z.array(z.string()),
  filters: z.array(z.string()),
  tried: z.array(z.object({ test: z.string(), ok: z.boolean(), error: z.string().optional() })),
});

/**
 * What the decode detection found (see `hardwareDecode`).
 */
export type HardwareDecode = z.infer<typeof hardwareDecode>;

/**
 * What the detection found on one machine: the ffmpeg version line it tested with, the platform
 * and CPU type, the H.264 and HEVC hardware encoders that passed a test encode (null for none),
 * the hardware ProRes encoder for intermediate files (null for none), each test encode, and the
 * hardware decode.
 */
export const videoEncoders = z.object({
  ffmpeg: z.string(),
  platform: z.string(),
  arch: z.string(),
  checked_at: z.string(),
  h264: z.string().nullable(),
  hevc: z.string().nullable(),
  prores: z.string().nullable(),
  tried: z.array(tried),
  decode: hardwareDecode,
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
    prores: null,
    tried: [],
    decode: { hwaccel: null, codecs: [], filters: [], tried: [] },
  };
  if (ffmpeg === '') return found;
  const listing = run('ffmpeg', ['-hide_banner', '-encoders']).stdout;
  const families = familiesFor(platform, arch);
  for (const family of families) {
    for (const encoder of listedEncoders(listing, family)) {
      const codec = encoder.startsWith('h264_') ? 'h264' : 'hevc';
      if (found[codec] !== null) continue;
      const result = testEncode(run, encoder);
      found.tried.push({ encoder, ...result });
      if (result.ok) found[codec] = encoder;
    }
  }
  if (families.includes('videotoolbox') && isListed(listing, 'prores_videotoolbox')) {
    const result = testEncode(run, 'prores_videotoolbox');
    found.tried.push({ encoder: 'prores_videotoolbox', ...result });
    if (result.ok) found.prores = 'prores_videotoolbox';
  }
  if (families.includes('videotoolbox')) found.decode = detectDecode(run, listing, found);
  return found;
}

/**
 * True when `ffmpeg -encoders` lists the video encoder `name`.
 */
function isListed(listing: string, name: string): boolean {
  return new RegExp(`^\\s*V\\S*\\s+${name}\\s`, 'm').test(listing);
}

/**
 * The GPU frames of VideoToolbox: decoded frames stay in GPU memory for the `_vt` filters and the
 * VideoToolbox encoders.
 */
export const VT_GPU_DECODE = [
  '-hwaccel',
  'videotoolbox',
  '-hwaccel_output_format',
  'videotoolbox_vld',
];

/**
 * VideoToolbox decode with the frames copied to system memory, for filters that run on the CPU.
 * ffmpeg decodes in software when VideoToolbox cannot decode the stream.
 */
export const VT_SYSTEM_DECODE = ['-hwaccel', 'videotoolbox'];

/**
 * The last line of a failed command's stderr, or its exit code.
 */
function failure(result: CommandResult): string {
  const reason = (result.stderr ?? '').trim().split('\n').at(-1) ?? '';
  return reason === '' ? `exit ${String(result.code)}` : reason;
}

/**
 * Finds the VideoToolbox decode of this machine: when `ffmpeg -hwaccels` lists it, a few frames of
 * a test pattern are encoded per codec (H.264, HEVC, ProRes, with the encoder the machine has) and
 * decoded into GPU frames through `scale_vt`. A codec that passes is decoded on the GPU; a frame
 * that would land in system memory (ffmpeg's silent software fallback) makes `scale_vt` fail, so
 * the test cannot pass by mistake. `transpose_vt` (the turn of a phone video) is tested on the
 * H.264 frames.
 */
function detectDecode(run: CommandRunner, listing: string, found: VideoEncoders): HardwareDecode {
  const decode: HardwareDecode = { hwaccel: null, codecs: [], filters: [], tried: [] };
  const hwaccels = run('ffmpeg', ['-hide_banner', '-hwaccels']);
  if (hwaccels.code !== 0 || !/^\s*videotoolbox\s*$/m.test(hwaccels.stdout)) return decode;
  const sampleEncoders: Record<string, string | null> = {
    h264: found.h264 ?? (isListed(listing, 'libx264') ? 'libx264' : null),
    hevc: found.hevc ?? (isListed(listing, 'libx265') ? 'libx265' : null),
    prores: found.prores ?? (isListed(listing, 'prores_ks') ? 'prores_ks' : null),
  };
  const dir = mkdtempSync(join(tmpdir(), 'mycs-decode-'));
  try {
    for (const [codec, encoder] of Object.entries(sampleEncoders)) {
      if (encoder === null) continue;
      const sample = join(dir, `${codec}.mov`);
      const made = run('ffmpeg', [
        ...['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi'],
        ...['-i', 'testsrc2=s=256x256:r=30', '-frames:v', '8', '-c:v', encoder, sample],
      ]);
      if (made.code !== 0) {
        decode.tried.push({ test: `decode ${codec}`, ok: false, error: failure(made) });
        continue;
      }
      const result = run('ffmpeg', [
        ...['-hide_banner', '-v', 'error', ...VT_GPU_DECODE, '-i', sample],
        ...['-vf', 'scale_vt=128:128', '-f', 'null', '-'],
      ]);
      decode.tried.push({
        test: `decode ${codec}`,
        ok: result.code === 0,
        ...(result.code === 0 ? {} : { error: failure(result) }),
      });
      if (result.code !== 0) continue;
      decode.codecs.push(codec);
      if (codec !== 'h264') continue;
      const turned = run('ffmpeg', [
        ...['-hide_banner', '-v', 'error', ...VT_GPU_DECODE, '-i', sample],
        ...['-vf', 'transpose_vt=dir=clock', '-f', 'null', '-'],
      ]);
      decode.tried.push({
        test: 'transpose_vt',
        ok: turned.code === 0,
        ...(turned.code === 0 ? {} : { error: failure(turned) }),
      });
      if (turned.code === 0) decode.filters.push('transpose_vt');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (decode.codecs.length > 0) {
    decode.hwaccel = 'videotoolbox';
    decode.filters.unshift('scale_vt');
  }
  return decode;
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
 * How one encode decodes its video input: `videotoolbox` or `software`, whether the frames stay
 * on the GPU from the decoder to the encoder (`gpu`), the ffmpeg options that go before that
 * input's `-i`, and why software decodes when it does.
 */
export interface DecodeChoice {
  decoder: 'videotoolbox' | 'software';
  gpu: boolean;
  input: string[];
  reason?: string;
}

/**
 * What an encode's video input needs from the decoder: the codec of the input stream, whether it
 * carries a turn (a phone video; ffmpeg turns GPU frames with `transpose_vt`), and whether every
 * filter of the chain has a GPU form (`gpuChain`).
 */
export interface DecodeNeeds {
  codec?: string | undefined;
  rotated?: boolean | undefined;
  gpuChain: boolean;
}

/**
 * Picks the decode of one encode. Software when hardware video is off (`forced`), when the machine
 * has no tested hardware decoder, or when it did not decode `codec` in its test. Otherwise
 * VideoToolbox, with the frames kept on the GPU when every filter has a GPU form, the encoder is a
 * VideoToolbox encoder that takes GPU frames, and a turned input has `transpose_vt`; else the
 * frames are copied to system memory for the CPU filters.
 */
export function chooseDecode(
  found: VideoEncoders | undefined,
  forced: string | undefined,
  needs: DecodeNeeds,
  encoder: string,
): DecodeChoice {
  const software = (reason: string): DecodeChoice => ({
    decoder: 'software',
    gpu: false,
    input: [],
    reason,
  });
  if (forced !== undefined) return software(forced);
  if (found === undefined || found.decode.hwaccel === null) {
    return software('no hardware decoder passed its test decode on this machine');
  }
  if (needs.codec === undefined || !found.decode.codecs.includes(needs.codec)) {
    return software(
      `${found.decode.hwaccel} did not decode ${needs.codec ?? 'this stream'} in its test`,
    );
  }
  const gpu =
    needs.gpuChain &&
    encoder.endsWith('_videotoolbox') &&
    found.decode.filters.includes('scale_vt') &&
    (needs.rotated !== true || found.decode.filters.includes('transpose_vt'));
  return {
    decoder: 'videotoolbox',
    gpu,
    input: gpu ? [...VT_GPU_DECODE] : [...VT_SYSTEM_DECODE],
  };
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
