import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAssets, readEvents } from '../src/core/index.js';
import { BUNDLE, cliRunner } from './cli/bundle.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The clip tools run the real ffmpeg and ffprobe on media made here with ffmpeg's lavfi test
 * sources; no media file is committed.
 */

/*
 * Each test encodes real video, which takes several seconds on a shared CI runner; the
 * 5 s default is too short there.
 */
const SLOW = { timeout: 30_000 };

let project: string;
let home: string;

beforeEach(() => {
  project = makeTempDir('mycs-clips-');
  home = makeTempDir('mycs-home-');
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({ project: () => project, home: () => home });

/**
 * Makes `sources/<name>` with ffmpeg from lavfi inputs and a filter graph that ends in `[v]`,
 * plus a 440 Hz tone of `seconds`; returns its project path.
 */
function makeSource(name: string, seconds: number, inputs: string[], graph: string): string {
  const path = `sources/${name}`;
  const lavfi = inputs.flatMap((source) => ['-f', 'lavfi', '-i', source]);
  execFileSync('ffmpeg', [
    '-v',
    'error',
    ...lavfi,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${seconds}`,
    '-filter_complex',
    graph,
    '-map',
    '[v]',
    '-map',
    `${inputs.length}:a`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    join(project, path),
  ]);
  return path;
}

/**
 * A 16:9 talk stand-in: 8 s of the moving test pattern at 1280x720, 30 fps, with a tone.
 */
function talk(): string {
  return makeSource('talk.mp4', 8, ['testsrc2=duration=8:size=1280x720:rate=30'], '[0:v]null[v]');
}

/**
 * 8 s at 1280x720: 4 s of the test pattern, 1 s of black, then 1 s of pattern that freezes on
 * its last frame for 2 s.
 */
function flawed(): string {
  return makeSource(
    'flawed.mp4',
    8,
    [
      'testsrc2=duration=4:size=1280x720:rate=30',
      'color=black:duration=1:size=1280x720:rate=30',
      'testsrc2=duration=1:size=1280x720:rate=30',
    ],
    '[2:v]tpad=stop_mode=clone:stop_duration=2[f];[0:v][1:v][f]concat=n=3:v=1:a=0[v]',
  );
}

/**
 * Starts a quick run and brings a source in with `mycs asset add`; returns its asset id.
 */
function addSource(path: string): string {
  const added = cli.ok('asset', 'add', path, '--licence', 'public-domain', '--source', 'lavfi');
  return added['asset_id'] as string;
}

function startRun(): void {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Talk clips', '--size', 'quick');
}

interface Probe {
  format: { duration: string };
  streams: { codec_type: string; codec_name: string; width?: number; height?: number }[];
}

function ffprobe(path: string): Probe {
  return JSON.parse(
    execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', join(project, path)],
      { encoding: 'utf8' },
    ),
  ) as Probe;
}

/**
 * The mean colour of the first frame of a video, as [r, g, b].
 */
function meanColour(path: string): number[] {
  const rgb = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-i',
    join(project, path),
    '-frames:v',
    '1',
    '-vf',
    'scale=1:1:flags=area',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    '-',
  ]);
  return [...rgb];
}

function checkData(asset: string): Record<string, Record<string, unknown>> {
  const checks = readEvents(project)
    .filter((event) => event.type === 'check')
    .map((event) => event.data as Record<string, unknown>)
    .filter((data) => data['asset'] === asset);
  return Object.fromEntries(checks.map((check) => [check['name'], check]));
}

describe('mycs run video.cut', SLOW, () => {
  it('cuts a 16:9 source into a 1080x1920 H.264 and AAC clip of the exact length, with faststart', () => {
    startRun();
    const source = addSource(talk());

    const contract = cli.ok(
      'run',
      'video.cut',
      '--source',
      source,
      '--in',
      '2.5',
      '--out',
      '5.5',
      '--slot',
      'clip-1',
    );

    const id = contract['asset_id'] as string;
    const path = `assets/video.edit/${id}.mp4`;
    expect(contract).toEqual({
      asset_id: expect.stringMatching(/^as_/),
      path,
      type: 'video',
      cost_usd: 0,
      parents: [source],
      checks: ['duration', 'size', 'black_frames', 'audio'].map((name) => ({
        id: expect.stringMatching(/^ck_/),
        kind: 'measured',
        name,
        verdict: 'pass',
      })),
    });
    const probe = ffprobe(path);
    expect(probe.streams.map((s) => [s.codec_type, s.codec_name, s.width, s.height])).toEqual([
      ['video', 'h264', 1080, 1920],
      ['audio', 'aac', undefined, undefined],
    ]);
    expect(Math.abs(Number(probe.format.duration) - 3)).toBeLessThanOrEqual(1 / 30);
    // faststart: the index (moov) comes before the media data (mdat).
    const bytes = readFileSync(join(project, path));
    expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat'));
    expect(checkData(id)['duration']).toMatchObject({ value: 3, threshold: 3, verdict: 'pass' });
    expect(readAssets(project).at(-1)).toMatchObject({
      id,
      parents: [source],
      made: { tool: 'video.cut', settings: { in: 2.5, out: 5.5, aspect: '9:16', crop_x: 0.5 } },
      rights: { licence: 'public-domain', source: 'lavfi' },
    });
    expect(readEvents(project).filter((event) => event.type === 'asset.add')).toContainEqual(
      expect.objectContaining({ data: { asset: id, slot: 'clip-1' } }),
    );
  });

  it('moves the crop window with --crop-x, as a fraction of the source width', () => {
    startRun();
    // Left half red, right half blue.
    const source = addSource(
      makeSource(
        'halves.mp4',
        2,
        ['color=red:duration=2:size=640x720:rate=25', 'color=blue:duration=2:size=640x720:rate=25'],
        '[0:v][1:v]hstack[v]',
      ),
    );

    const left = cli.ok(
      'run',
      'video.cut',
      '--source',
      source,
      '--in',
      '0',
      '--out',
      '1',
      '--crop-x',
      '0',
    );
    const right = cli.ok(
      'run',
      'video.cut',
      '--source',
      source,
      '--in',
      '0',
      '--out',
      '1',
      '--crop-x',
      '1',
    );

    const [lr, , lb] = meanColour(left['path'] as string);
    const [rr, , rb] = meanColour(right['path'] as string);
    expect([lr! > 200, lb! < 50]).toEqual([true, true]);
    expect([rr! < 50, rb! > 200]).toEqual([true, true]);
  });

  it('fails the black_frames check when the clip holds a black stretch', () => {
    startRun();
    const source = addSource(flawed());

    const contract = cli.ok(
      'run',
      'video.cut',
      '--source',
      source,
      '--in',
      '3',
      '--out',
      '6',
      '--slot',
      'clip-1',
    );

    const id = contract['asset_id'] as string;
    expect(checkData(id)['black_frames']).toMatchObject({
      verdict: 'fail',
      value: 1,
      evidence: 'black at 1–2 s',
    });
    expect(cli.json('end')).toMatchObject({ status: 3, json: { code: 'delivery_blocked' } });
  });

  it('records nothing for an --out past the end of the source', () => {
    startRun();
    const source = addSource(talk());
    const eventsBefore = readEvents(project).length;

    const result = cli.json('run', 'video.cut', '--source', source, '--in', '2', '--out', '9');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toEqual({
      error: '--out 9 is past the end of the source (8 s)',
      hint: 'pass an --out of at most 8',
    });
    expect(readEvents(project)).toHaveLength(eventsBefore);
    expect(existsSync(join(project, 'assets/video.edit'))).toBe(false);
  });

  it('points at mycs doctor when ffmpeg is not installed', () => {
    startRun();
    const source = addSource(talk());

    // The bundle runs under the absolute Node path, so an empty PATH hides only ffmpeg.
    const result = spawnSync(
      process.execPath,
      [BUNDLE, 'run', 'video.cut', '--source', source, '--in', '0', '--out', '1'],
      {
        cwd: project,
        encoding: 'utf8',
        env: { ...process.env, PATH: '', MY_CREATIVE_STUDIO_HOME: home },
      },
    );

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toEqual({
      error: 'ffprobe is not installed or not on PATH',
      hint: 'run mycs doctor: it shows how to install ffmpeg (with ffprobe) on this machine',
    });
  });
});

describe('mycs run video.probe', SLOW, () => {
  it('measures loudness, black, frozen and size against the social-9x16 profile', () => {
    startRun();
    const source = addSource(flawed());

    const contract = cli.ok('run', 'video.probe', '--source', source);

    const id = contract['asset_id'] as string;
    expect(contract).toMatchObject({
      path: `assets/video.measure/${id}.json`,
      type: 'text',
      parents: [source],
    });
    const checks = checkData(id);
    expect(Object.keys(checks)).toEqual([
      'duration',
      'size',
      'fps',
      'black_frames',
      'frozen_frames',
      'silence',
      'loudness',
      'true_peak',
    ]);
    expect(checks['duration']).toMatchObject({ value: 8, verdict: 'pass' });
    expect(checks['size']).toMatchObject({
      value: '1280x720',
      threshold: '1080x1920',
      verdict: 'fail',
    });
    expect(checks['fps']).toMatchObject({ value: 30, verdict: 'pass' });
    expect(checks['black_frames']).toMatchObject({
      value: 1,
      verdict: 'fail',
      evidence: 'black at 4–5 s',
    });
    expect(checks['frozen_frames']).toMatchObject({ verdict: 'fail' });
    expect(checks['frozen_frames']?.['evidence']).toMatch(/^frozen at 5\.\d+–8 s$/);
    expect(checks['silence']).toMatchObject({ value: 0, verdict: 'pass' });
    // A sine at ffmpeg's default amplitude (1/8) is about -21.8 LUFS, -16.5 dBTP.
    expect(checks['loudness']).toMatchObject({
      metric: 'LUFS',
      threshold: '-14 ±1',
      verdict: 'fail',
    });
    expect(checks['loudness']?.['value']).toBeCloseTo(-21.8, 0);
    expect(checks['true_peak']).toMatchObject({ metric: 'dBTP', threshold: -1, verdict: 'pass' });
    const report = JSON.parse(
      readFileSync(join(project, `assets/video.measure/${id}.json`), 'utf8'),
    );
    expect(report).toMatchObject({ profile: 'social-9x16', black: [{ start: 4, end: 5 }] });
  });

  it('does not block delivery with the failed checks of a source probe, only of a take', () => {
    startRun();
    const source = addSource(talk());

    const probe = cli.ok('run', 'video.probe', '--source', source);
    const status = cli.ok('status', '--json');
    const ended = cli.json('end');

    expect(probe['checks']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'size', verdict: 'fail' }),
        expect.objectContaining({ name: 'loudness', verdict: 'fail' }),
      ]),
    );
    expect(status).toMatchObject({ delivery_blockers: [] });
    expect(ended).toMatchObject({ status: 0, json: { type: 'run.end' } });
  });

  it('blocks delivery with the same failed checks on a take of a slot', () => {
    startRun();
    const source = addSource(talk());

    const take = cli.ok('run', 'video.probe', '--source', source, '--slot', 'clip-1');
    const ended = cli.json('end');

    const failed = (take['checks'] as { name: string; verdict: string }[])
      .filter((check) => check.verdict === 'fail')
      .map((check) => check.name);
    expect(failed).toEqual(['size', 'loudness']);
    expect(ended).toMatchObject({
      status: 3,
      json: {
        code: 'delivery_blocked',
        message: expect.stringMatching(/size ck_\w+ \(fail\), loudness ck_\w+ \(fail\)/),
      },
    });
  });

  it('takes a threshold from the home settings checks key', () => {
    writeFileSync(
      join(home, 'settings.json'),
      JSON.stringify({ checks: { 'social-9x16.loudness_lufs': -22 } }),
    );
    startRun();
    const source = addSource(talk());

    const contract = cli.ok('run', 'video.probe', '--source', source);

    expect(checkData(contract['asset_id'] as string)['loudness']).toMatchObject({
      threshold: '-22 ±1',
      verdict: 'pass',
    });
  });

  it('refuses a checks setting that names no threshold of the profile', () => {
    writeFileSync(
      join(home, 'settings.json'),
      JSON.stringify({ checks: { 'social-9x16.loudness': -16 } }),
    );
    startRun();
    const source = addSource(talk());

    const result = cli.json('run', 'video.probe', '--source', source);

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error:
        'the checks setting "social-9x16.loudness" is not a number for a threshold of social-9x16',
      hint: expect.stringContaining('social-9x16.loudness_lufs'),
    });
  });
});

describe('mycs run frames.contact', SLOW, () => {
  it('makes a PNG sheet of 3 frames, each fitted in 640 pixels', () => {
    startRun();
    const source = addSource(talk());
    const clip = cli.ok('run', 'video.cut', '--source', source, '--in', '1', '--out', '4');

    const wide = cli.ok('run', 'frames.contact', '--source', source);
    const tall = cli.ok('run', 'frames.contact', '--source', clip['asset_id'] as string);

    for (const [sheet, width, height] of [
      [wide, 1920, 360],
      [tall, 1080, 640],
    ] as const) {
      expect(sheet).toMatchObject({ type: 'image', checks: [] });
      expect(sheet['path']).toMatch(/^assets\/frames\.contact\/as_\w+\.png$/);
      const [stream] = ffprobe(sheet['path'] as string).streams;
      expect([stream?.codec_name, stream?.width, stream?.height]).toEqual(['png', width, height]);
    }
  });
});
