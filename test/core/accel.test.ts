import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type CommandRunner,
  type VideoEncoders,
  chooseDecode,
  chooseH264,
  detectEncoders,
  encodersCacheFile,
  machineEncoders,
  runCommand,
  videoEncodeArgs,
  videotoolboxQuality,
} from '../../src/core/accel.js';
import { tempProject } from './builders.js';
import { encoderListing } from './fake-probe.js';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function tempHome(): string {
  const { dir, cleanup } = tempProject();
  cleanups.push(cleanup);
  return dir;
}

/**
 * What the fake ffmpeg decodes: the hwaccels it lists, and the test decodes (`decode h264`,
 * `transpose_vt`) that fail, with ffmpeg's last error line.
 */
interface FakeDecode {
  hwaccels?: string[];
  failing?: Record<string, string>;
}

/**
 * A fake ffmpeg: its version line, its encoder list, and the encoders whose test encode fails.
 * It records every test encode it gets, and every test decode in `decoded`.
 */
function fakeFfmpeg(
  listed: string[],
  failing: Record<string, string> = {},
  version = 'ffmpeg 8.0',
  decode: FakeDecode = {},
) {
  const tested: string[] = [];
  const decoded: string[] = [];
  const run: CommandRunner = (_command, args) => {
    if (args.includes('-version')) return { code: 0, stdout: `${version}\n` };
    if (args.includes('-encoders')) return { code: 0, stdout: encoderListing(listed) };
    if (args.includes('-hwaccels')) {
      return {
        code: 0,
        stdout: ['Hardware acceleration methods:', ...(decode.hwaccels ?? [])].join('\n'),
      };
    }
    if (args.includes('-hwaccel')) {
      const sample = args[args.indexOf('-i') + 1] ?? '';
      const test = args.join(' ').includes('transpose_vt')
        ? 'transpose_vt'
        : `decode ${basename(sample).replace('.mov', '')}`;
      decoded.push(test);
      const error = decode.failing?.[test];
      return error === undefined ? { code: 0, stdout: '' } : { code: 1, stdout: '', stderr: error };
    }
    // The few frames of a test decode sample: made by any encoder.
    if (args.includes('8')) return { code: 0, stdout: '' };
    const encoder = args[args.indexOf('-c:v') + 1] ?? '';
    tested.push(encoder);
    const error = failing[encoder];
    return error === undefined ? { code: 0, stdout: '' } : { code: 1, stdout: '', stderr: error };
  };
  return { run, tested, decoded };
}

describe('videoEncodeArgs', () => {
  it('gives each family its constant-quality mode at the CRF', () => {
    expect(videoEncodeArgs('libx264', { crf: 18 }).output).toEqual([
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      '18',
      '-profile:v',
      'high',
      '-pix_fmt',
      'yuv420p',
    ]);
    expect(videoEncodeArgs('h264_videotoolbox', { crf: 20, maxKbps: 8000 }).output).toEqual([
      '-c:v',
      'h264_videotoolbox',
      '-q:v',
      '75',
      '-maxrate',
      '8000k',
      '-bufsize',
      '16000k',
      '-profile:v',
      'high',
      '-pix_fmt',
      'yuv420p',
    ]);
    expect(videoEncodeArgs('h264_nvenc', { crf: 18 }).output.join(' ')).toBe(
      '-c:v h264_nvenc -preset p5 -rc vbr -cq 18 -b:v 0 -profile:v high -pix_fmt yuv420p',
    );
    expect(videoEncodeArgs('hevc_qsv', { crf: 23 }).output.join(' ')).toBe(
      '-c:v hevc_qsv -global_quality 23 -pix_fmt nv12',
    );
    expect(videoEncodeArgs('h264_vaapi', { crf: 18 })).toEqual({
      input: ['-vaapi_device', '/dev/dri/renderD128'],
      filter: 'format=nv12,hwupload',
      output: ['-c:v', 'h264_vaapi', '-qp', '18', '-profile:v', 'high'],
    });
  });

  it('encodes ProRes 422 on the engine as it comes from the GPU, else from 10-bit 4:2:2', () => {
    expect(videoEncodeArgs('prores_videotoolbox', { crf: 18 }, true).output.join(' ')).toBe(
      '-c:v prores_videotoolbox -profile:v standard',
    );
    expect(videoEncodeArgs('prores_videotoolbox', { crf: 18 }).output.join(' ')).toBe(
      '-c:v prores_videotoolbox -profile:v standard -pix_fmt p210le',
    );
    expect(videoEncodeArgs('prores_ks', { crf: 18 }).output.join(' ')).toBe(
      '-c:v prores_ks -profile:v 2 -vendor apl0 -pix_fmt yuv422p10le',
    );
  });

  it('leaves the pixel format to GPU frames for a VideoToolbox H.264 encode', () => {
    expect(videoEncodeArgs('h264_videotoolbox', { crf: 18 }, true).output).not.toContain(
      '-pix_fmt',
    );
  });

  it('maps a CRF to the VideoToolbox quality between the measured points', () => {
    expect([10, 16, 17, 18, 21, 28, 35].map(videotoolboxQuality)).toEqual([
      90, 85, 83, 80, 73, 55, 55,
    ]);
  });
});

describe('detectEncoders', () => {
  it('uses the first family whose test encode works and records each test', () => {
    const { run, tested } = fakeFfmpeg(['h264_nvenc', 'hevc_nvenc', 'h264_qsv', 'h264_vaapi'], {
      h264_nvenc: 'Cannot load libcuda.so.1',
    });

    const found = detectEncoders(run, 'linux', 'x64', new Date('2026-12-03T00:00:00Z'));

    expect(found).toEqual({
      ffmpeg: 'ffmpeg 8.0',
      platform: 'linux',
      arch: 'x64',
      checked_at: '2026-12-03T00:00:00.000Z',
      h264: 'h264_qsv',
      hevc: 'hevc_nvenc',
      prores: null,
      tried: [
        { encoder: 'h264_nvenc', ok: false, error: 'Cannot load libcuda.so.1' },
        { encoder: 'hevc_nvenc', ok: true },
        { encoder: 'h264_qsv', ok: true },
      ],
      decode: { hwaccel: null, codecs: [], filters: [], tried: [] },
    });
    expect(tested).toEqual(['h264_nvenc', 'hevc_nvenc', 'h264_qsv']);
  });

  it('on Apple Silicon also tests the ProRes engine and a GPU decode per codec', () => {
    const { run, tested, decoded } = fakeFfmpeg(
      ['h264_videotoolbox', 'hevc_videotoolbox', 'prores_videotoolbox', 'prores_ks'],
      {},
      'ffmpeg 8.0',
      {
        hwaccels: ['videotoolbox'],
        failing: { 'decode prores': 'Failed setup for format videotoolbox_vld' },
      },
    );

    const found = detectEncoders(run, 'darwin', 'arm64', new Date('2026-12-03T00:00:00Z'));

    expect(found.prores).toBe('prores_videotoolbox');
    expect(found.decode).toEqual({
      hwaccel: 'videotoolbox',
      codecs: ['h264', 'hevc'],
      filters: ['scale_vt', 'transpose_vt'],
      tried: [
        { test: 'decode h264', ok: true },
        { test: 'transpose_vt', ok: true },
        { test: 'decode hevc', ok: true },
        { test: 'decode prores', ok: false, error: 'Failed setup for format videotoolbox_vld' },
      ],
    });
    expect(tested).toEqual(['h264_videotoolbox', 'hevc_videotoolbox', 'prores_videotoolbox']);
    expect(decoded).toEqual(['decode h264', 'transpose_vt', 'decode hevc', 'decode prores']);
  });

  it('records no hardware decode when ffmpeg lists no videotoolbox hwaccel', () => {
    const { run, decoded } = fakeFfmpeg(['h264_videotoolbox'], {}, 'ffmpeg 8.0', { hwaccels: [] });

    const found = detectEncoders(run, 'darwin', 'arm64');

    expect(found.decode).toEqual({ hwaccel: null, codecs: [], filters: [], tried: [] });
    expect(decoded).toEqual([]);
  });

  it('falls back to libx264 when every listed encoder fails its test encode', () => {
    const { run } = fakeFfmpeg(['h264_videotoolbox'], {
      h264_videotoolbox: 'Error: cannot create compression session',
    });

    const chosen = chooseH264({
      home: tempHome(),
      platform: 'darwin',
      arch: 'arm64',
      run,
      env: {},
    });

    expect(chosen).toEqual({
      name: 'libx264',
      reason: 'the hardware encoders failed their test encode: h264_videotoolbox',
    });
  });

  it('tests no VideoToolbox encoder on an Intel Mac', () => {
    const { run, tested } = fakeFfmpeg(['h264_videotoolbox']);

    expect(chooseH264({ home: tempHome(), platform: 'darwin', arch: 'x64', run, env: {} })).toEqual(
      { name: 'libx264', reason: 'no hardware H.264 encoder on this machine' },
    );
    expect(tested).toEqual([]);
  });
});

/**
 * A detection result of a machine whose VideoToolbox decodes H.264 (and HEVC when `hevc`), with
 * the given GPU filters.
 */
function machineWith(filters: string[], hevc = false): VideoEncoders {
  return {
    ffmpeg: 'ffmpeg 8.0',
    platform: 'darwin',
    arch: 'arm64',
    checked_at: '2026-12-03T00:00:00.000Z',
    h264: 'h264_videotoolbox',
    hevc: null,
    prores: 'prores_videotoolbox',
    tried: [],
    decode: {
      hwaccel: 'videotoolbox',
      codecs: hevc ? ['h264', 'hevc'] : ['h264'],
      filters,
      tried: [],
    },
  };
}

describe('chooseDecode', () => {
  const gpuDecode = ['-hwaccel', 'videotoolbox', '-hwaccel_output_format', 'videotoolbox_vld'];

  it('keeps frames on the GPU only when the chain and the encoder take GPU frames', () => {
    const found = machineWith(['scale_vt']);
    const h264 = { codec: 'h264', gpuChain: true };

    expect(chooseDecode(found, undefined, h264, 'prores_videotoolbox')).toEqual({
      decoder: 'videotoolbox',
      gpu: true,
      input: gpuDecode,
    });
    expect(
      chooseDecode(found, undefined, { ...h264, gpuChain: false }, 'h264_videotoolbox'),
    ).toEqual({
      decoder: 'videotoolbox',
      gpu: false,
      input: ['-hwaccel', 'videotoolbox'],
    });
    expect(chooseDecode(found, undefined, h264, 'libx264').gpu).toBe(false);
  });

  it('copies a turned video to system memory unless transpose_vt passed its test', () => {
    const turned = { codec: 'h264', rotated: true, gpuChain: true };

    expect(
      chooseDecode(machineWith(['scale_vt']), undefined, turned, 'h264_videotoolbox').gpu,
    ).toBe(false);
    expect(
      chooseDecode(
        machineWith(['scale_vt', 'transpose_vt']),
        undefined,
        turned,
        'h264_videotoolbox',
      ).gpu,
    ).toBe(true);
  });

  it('decodes in software for a codec that failed its test, with no hardware, or when forced', () => {
    const needs = { codec: 'hevc', gpuChain: true };

    expect(chooseDecode(machineWith(['scale_vt']), undefined, needs, 'h264_videotoolbox')).toEqual({
      decoder: 'software',
      gpu: false,
      input: [],
      reason: 'videotoolbox did not decode hevc in its test',
    });
    expect(chooseDecode(undefined, undefined, needs, 'libx264').reason).toBe(
      'no hardware decoder passed its test decode on this machine',
    );
    expect(
      chooseDecode(
        machineWith(['scale_vt'], true),
        'MYCS_HW_VIDEO=0 is set',
        needs,
        'h264_videotoolbox',
      ),
    ).toEqual({ decoder: 'software', gpu: false, input: [], reason: 'MYCS_HW_VIDEO=0 is set' });
  });
});

describe('machineEncoders', () => {
  it('tests once per machine and ffmpeg, then reads the cache in the studio home', () => {
    const home = tempHome();
    const first = fakeFfmpeg(['h264_videotoolbox']);
    const again = fakeFfmpeg(['h264_videotoolbox']);
    const upgraded = fakeFfmpeg(['h264_videotoolbox'], {}, 'ffmpeg 8.1');
    const options = { home, platform: 'darwin' as const, arch: 'arm64', env: {} };

    expect(chooseH264({ ...options, run: first.run })).toEqual({ name: 'h264_videotoolbox' });
    expect(chooseH264({ ...options, run: again.run })).toEqual({ name: 'h264_videotoolbox' });
    machineEncoders({ ...options, run: upgraded.run });

    expect(first.tested).toEqual(['h264_videotoolbox']);
    expect(again.tested).toEqual([]);
    expect(upgraded.tested).toEqual(['h264_videotoolbox']);
    expect(JSON.parse(readFileSync(encodersCacheFile(home), 'utf8'))).toMatchObject({
      ffmpeg: 'ffmpeg 8.1',
      h264: 'h264_videotoolbox',
    });
  });

  it('writes no cache in read-only mode and tests again after a bad cache file', () => {
    const home = tempHome();
    const { run, tested } = fakeFfmpeg(['h264_videotoolbox']);
    const options = { home, platform: 'darwin' as const, arch: 'arm64', env: {}, run };

    machineEncoders({ ...options, readOnly: true });
    expect(existsSync(encodersCacheFile(home))).toBe(false);
    machineEncoders(options);
    writeFileSync(encodersCacheFile(home), '{"h264":"h264_videotoolbox"}');
    machineEncoders(options);

    expect(tested).toEqual(['h264_videotoolbox', 'h264_videotoolbox', 'h264_videotoolbox']);
  });

  it('uses software when the setting or MYCS_HW_VIDEO=0 says so, and tests nothing', () => {
    const { run, tested } = fakeFfmpeg(['h264_videotoolbox']);
    const options = { home: tempHome(), platform: 'darwin' as const, arch: 'arm64', run };

    expect(chooseH264({ ...options, env: {}, setting: 'software' })).toEqual({
      name: 'libx264',
      reason: 'the setting video_encoder is software',
    });
    expect(chooseH264({ ...options, env: { MYCS_HW_VIDEO: '0' } })).toEqual({
      name: 'libx264',
      reason: 'MYCS_HW_VIDEO=0 is set',
    });
    expect(tested).toEqual([]);
  });
});

const encoders = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }).stdout;
const hasVideoToolbox =
  process.platform === 'darwin' &&
  process.arch === 'arm64' &&
  process.env['CI'] === undefined &&
  /\sh264_videotoolbox\s/.test(encoders ?? '');

/*
 * A real cold detection and encode starts several ffmpeg processes on the media engine: about
 * 1.5 s on an idle Apple Silicon Mac, and 3.1 to 5.8 s while the rest of the suite runs beside
 * it (load average 14 to 43). The limit leaves room above the slowest measured run.
 */
const HARDWARE_ENCODE_TIMEOUT_MS = 20_000;

describe.skipIf(!hasVideoToolbox)('hardware encode on this machine', () => {
  it(
    'picks VideoToolbox after a real test encode, and it makes an H.264 file',
    { timeout: HARDWARE_ENCODE_TIMEOUT_MS },
    () => {
      const home = tempHome();
      const chosen = chooseH264({ home, env: {} });
      const out = join(home, 'hw.mp4');
      const args = videoEncodeArgs(chosen.name, { crf: 20 });
      const encode = runCommand('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=640x360:rate=30:duration=1',
        ...args.output,
        out,
      ]);
      const codec = runCommand('ffprobe', [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=codec_name',
        '-of',
        'csv=p=0',
        out,
      ]);

      expect(chosen).toEqual({ name: 'h264_videotoolbox' });
      expect(encode.code).toBe(0);
      expect(codec.stdout.trim()).toBe('h264');
    },
  );
});
