import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type CommandRunner,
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
 * A fake ffmpeg: its version line, its encoder list, and the encoders whose test encode fails.
 * It records every test encode it gets.
 */
function fakeFfmpeg(
  listed: string[],
  failing: Record<string, string> = {},
  version = 'ffmpeg 8.0',
) {
  const tested: string[] = [];
  const run: CommandRunner = (_command, args) => {
    if (args.includes('-version')) return { code: 0, stdout: `${version}\n` };
    if (args.includes('-encoders')) return { code: 0, stdout: encoderListing(listed) };
    const encoder = args[args.indexOf('-c:v') + 1] ?? '';
    tested.push(encoder);
    const error = failing[encoder];
    return error === undefined ? { code: 0, stdout: '' } : { code: 1, stdout: '', stderr: error };
  };
  return { run, tested };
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
      tried: [
        { encoder: 'h264_nvenc', ok: false, error: 'Cannot load libcuda.so.1' },
        { encoder: 'hevc_nvenc', ok: true },
        { encoder: 'h264_qsv', ok: true },
      ],
    });
    expect(tested).toEqual(['h264_nvenc', 'hevc_nvenc', 'h264_qsv']);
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

describe.skipIf(!hasVideoToolbox)('hardware encode on this machine', () => {
  it('picks VideoToolbox after a real test encode, and it makes an H.264 file', () => {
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
  });
});
