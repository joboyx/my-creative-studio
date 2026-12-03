import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAssets } from '../src/core/index.js';
import { FAKE_TOOL_BUNDLE, cliRunner } from './cli/bundle.js';
import { ffprobe, makeSource, seedMachineEncoder } from './cli/media.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The edit tools run the real ffmpeg on short media made here with lavfi. In the test bundle,
 * video.reframe and video.search get fake model runners (test/fixtures/fake-tool/fake-vision.ts),
 * so no model is downloaded. MYCS_HW_VIDEO=0 makes every encode libx264, so the encoder the
 * tools record is the same on every machine.
 */

let project: string;
let home: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  project = makeTempDir('mycs-edit-');
  home = makeTempDir('mycs-home-');
  env = { MYCS_HW_VIDEO: '0' };
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({
  project: () => project,
  home: () => home,
  bundle: FAKE_TOOL_BUNDLE,
  env: () => env,
});

const SOFTWARE = { encoder: 'libx264', encoder_fallback: 'MYCS_HW_VIDEO=0 is set' };

function startRun(): void {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Edit tools', '--size', 'quick');
}

function add(path: string, type?: string): string {
  const args = ['asset', 'add', path, '--licence', 'public-domain', '--source', 'lavfi'];
  return cli.ok(...args, ...(type === undefined ? [] : ['--type', type]))['asset_id'] as string;
}

/**
 * Writes a JSON file in the project and brings it in as a text asset; returns its asset id.
 */
function addJson(path: string, body: unknown): string {
  writeFileSync(join(project, path), JSON.stringify(body));
  return add(path, 'text');
}

function verdicts(contract: Record<string, unknown>): Record<string, string> {
  const checks = contract['checks'] as { name: string; verdict: string }[];
  return Object.fromEntries(checks.map((check) => [check.name, check.verdict]));
}

function settingsOf(asset: string): Record<string, unknown> | undefined {
  return readAssets(project).find((record) => record.id === asset)?.made.settings;
}

function duration(path: string): number {
  return Math.round(Number(ffprobe(project, path).format.duration) * 10) / 10;
}

/**
 * The mean colour of the frame at `t` seconds, as [r, g, b].
 */
function colourAt(path: string, t: number): number[] {
  const rgb = execFileSync(
    'ffmpeg',
    [
      ...['-v', 'error', '-ss', String(t), '-i', join(project, path)],
      ...['-frames:v', '1', '-vf', 'scale=1:1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24'],
      '-',
    ],
    { encoding: 'buffer' },
  );
  return [...rgb];
}

/**
 * 6 s at 1280x720: 2 s of the test pattern, 2 s of plain blue, 2 s of the Mandelbrot set, so
 * the hard cuts fall at 2 s and 4 s.
 */
function threeShots(): string {
  return makeSource(
    project,
    'shots.mp4',
    6,
    [
      'testsrc2=duration=2:size=1280x720:rate=30',
      'color=c=0x1040c0:duration=2:size=1280x720:rate=30',
      'mandelbrot=size=1280x720:rate=30,trim=duration=2',
    ],
    '[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[v]',
  );
}

describe('mycs run video.assemble', SLOW, () => {
  it('renders an edit list with a title card, a crossfade and a dip, and keeps the list as a parent', () => {
    startRun();
    const clip = add(
      makeSource(
        project,
        'pattern.mp4',
        6,
        ['testsrc2=duration=6:size=1280x720:rate=30'],
        '[0:v]null[v]',
      ),
    );
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xc02020:size=800x600'],
      ...['-frames:v', '1', join(project, 'sources', 'still.png')],
    ]);
    const still = add('sources/still.png');
    const list = addJson('sources/cut.json', {
      size: { width: 640, height: 360 },
      fps: 30,
      clips: [
        { title: 'Field notes', subtitle: 'A short test', duration: 2 },
        { asset: clip, in: 1, out: 4, transition: { type: 'crossfade', duration: 0.5 } },
        { asset: still, duration: 2, transition: { type: 'dip', duration: 0.5 } },
      ],
    });

    const made = cli.ok('run', 'video.assemble', '--list', list, '--deliverable', 'cut-16x9');

    expect(made).toMatchObject({
      type: 'video',
      parents: [list, clip, still],
      version: { deliverable: 'cut-16x9', version: 1, path: 'renders/cut-16x9/v1.mp4' },
    });
    expect(verdicts(made)).toEqual({
      duration: 'pass',
      size: 'pass',
      fps: 'pass',
      black_gaps: 'pass',
      audio: 'pass',
    });
    // 2 + 3 + 2 s, less the 0.5 s crossfade and the 0.5 s dip.
    expect(duration('renders/cut-16x9/v1.mp4')).toBe(6);
    const video = ffprobe(project, 'renders/cut-16x9/v1.mp4').streams[0];
    expect([video?.width, video?.height, video?.avg_frame_rate]).toEqual([640, 360, '30/1']);
    // The title card's dark background, then the red still after the dip.
    expect(colourAt('renders/cut-16x9/v1.mp4', 0.1)[0]).toBeLessThan(40);
    const red = colourAt('renders/cut-16x9/v1.mp4', 5.5);
    expect(red[0]).toBeGreaterThan(150);
    expect(red[2]).toBeLessThan(60);
    expect(settingsOf(made['asset_id'] as string)).toMatchObject({
      duration_s: 6,
      clips: 3,
      timeline: [
        { start: 0, end: 2, kind: 'title', label: 'Field notes', transition: 'cut' },
        { start: 1.5, end: 4.5, kind: 'video', label: `${clip} 1–4 s`, transition: 'crossfade' },
        { start: 4, end: 6, kind: 'image', label: still, transition: 'dip' },
      ],
      ...SOFTWARE,
    });
  });

  it('fails with the field that does not fit the edit list', () => {
    startRun();
    const list = addJson('sources/cut.json', { size: { width: 640, height: 360 }, clips: [] });

    const result = cli.json('run', 'video.assemble', '--list', list, '--deliverable', 'cut');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)['error']).toMatch(/fps/);
  });
});

describe('mycs run video.reframe', SLOW, () => {
  it('crops to 9:16 along the subject path and measures subject_in_frame', () => {
    startRun();
    const source = add(
      makeSource(
        project,
        'wide.mp4',
        4,
        ['testsrc2=duration=4:size=1280x720:rate=30'],
        '[0:v]null[v]',
      ),
    );
    // A face that walks from the left third to the right third.
    const samples = Array.from({ length: 17 }, (_, index) => ({
      t: index * 0.25,
      subjects: [{ kind: 'face', x: 200 + index * 50, y: 200, w: 120, h: 120, score: 0.9 }],
    }));
    const fixture = join(home, 'subjects.json');
    writeFileSync(
      fixture,
      JSON.stringify({ width: 1280, height: 720, fps: 4, duration_s: 4, samples }),
    );
    env = { ...env, MYCS_FAKE_SUBJECTS: fixture };

    const made = cli.ok('run', 'video.reframe', '--source', source);

    expect(verdicts(made)).toEqual({
      duration: 'pass',
      size: 'pass',
      subject_in_frame: 'pass',
      audio: 'pass',
    });
    const video = ffprobe(project, made['path'] as string).streams[0];
    expect([video?.width, video?.height]).toEqual([1080, 1920]);
    expect(duration(made['path'] as string)).toBe(4);
    expect(settingsOf(made['asset_id'] as string)).toMatchObject({
      aspect: '9:16',
      ...SOFTWARE,
      backend: 'opencv',
      device: 'cpu',
    });
  });

  it.each([
    {
      machine: { MYCS_FAKE_DEVICES: 'mps,cpu' },
      settings: { backend: 'apple-vision', device: 'mps' },
    },
    {
      machine: { MYCS_FAKE_DEVICES: 'mps,cpu', MYCS_FAKE_UNAVAILABLE: 'mps' },
      settings: {
        backend: 'opencv',
        device: 'cpu',
        device_note: 'swiftc is not installed (xcode-select --install)',
      },
    },
    {
      machine: { MYCS_FAKE_DEVICES: 'cuda,cpu' },
      settings: { backend: 'opencv', device: 'cpu' },
    },
  ])(
    'finds the subjects with $settings.backend on $machine.MYCS_FAKE_DEVICES',
    ({ machine, settings }) => {
      startRun();
      const source = add(
        makeSource(
          project,
          'wide.mp4',
          1,
          ['testsrc2=duration=1:size=640x360:rate=30'],
          '[0:v]null[v]',
        ),
      );
      const fixture = join(home, 'subjects.json');
      writeFileSync(
        fixture,
        JSON.stringify({
          width: 640,
          height: 360,
          fps: 4,
          duration_s: 1,
          samples: [
            { t: 0, subjects: [{ kind: 'face', x: 280, y: 100, w: 80, h: 80, score: 0.9 }] },
          ],
        }),
      );
      env = { ...env, ...machine, MYCS_FAKE_SUBJECTS: fixture };

      // A fall back writes its reason to stderr, so only the exit code is checked.
      const made = cli.json('run', 'video.reframe', '--source', source, '--aspect', '1:1');

      expect(made.status, made.stderr).toBe(0);
      const recorded = settingsOf(made.json?.['asset_id'] as string) ?? {};
      expect({
        backend: recorded['backend'],
        device: recorded['device'],
        device_note: recorded['device_note'],
      }).toEqual({ device_note: undefined, ...settings });
    },
  );
});

describe('mycs run video.zoom', SLOW, () => {
  it('zooms to the regions of a zoom list and keeps the length and size', () => {
    startRun();
    const source = add(
      makeSource(
        project,
        'screen.mp4',
        4,
        ['testsrc2=duration=4:size=1280x720:rate=30'],
        '[0:v]null[v]',
      ),
    );
    writeFileSync(
      join(project, 'work', 'zooms.json'),
      JSON.stringify([{ start: 0.5, end: 3.5, region: { x: 100, y: 100, w: 320, h: 180 } }]),
    );

    const made = cli.ok('run', 'video.zoom', '--source', source, '--zooms', 'work/zooms.json');

    expect(verdicts(made)).toEqual({
      duration: 'pass',
      size: 'pass',
      zoom_targets: 'pass',
      audio: 'pass',
    });
    const video = ffprobe(project, made['path'] as string).streams[0];
    expect([video?.width, video?.height]).toEqual([1280, 720]);
    expect(duration(made['path'] as string)).toBe(4);
    // The region fills 90% of the frame width: 1280 × 0.9 / 320.
    expect(settingsOf(made['asset_id'] as string)).toMatchObject({
      zooms: [{ start: 0.5, end: 3.5, cx: 260, cy: 190, scale: 3.6, ease: 0.5 }],
      ...SOFTWARE,
    });
  });

  it('fails on a zoom that ends before it starts', () => {
    startRun();
    const source = add(
      makeSource(
        project,
        'screen.mp4',
        2,
        ['testsrc2=duration=2:size=640x360:rate=30'],
        '[0:v]null[v]',
      ),
    );
    writeFileSync(
      join(project, 'work', 'zooms.json'),
      JSON.stringify([{ start: 1.5, end: 1, x: 100, y: 100, scale: 2 }]),
    );

    const result = cli.json('run', 'video.zoom', '--source', source, '--zooms', 'work/zooms.json');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)['error']).toBe('zoom 1 ends before it starts');
  });
});

describe('the encoder of the edit tools', SLOW, () => {
  it('records libx264 and the reason when the hardware encoder of this machine fails', () => {
    startRun();
    env = {};
    // An encoder ffmpeg cannot open here, so the hardware encode fails and libx264 runs.
    seedMachineEncoder(home, 'h264_nvenc_missing');
    const source = add(
      makeSource(
        project,
        'screen.mp4',
        2,
        ['testsrc2=duration=2:size=640x360:rate=30'],
        '[0:v]null[v]',
      ),
    );
    writeFileSync(
      join(project, 'work', 'zooms.json'),
      JSON.stringify([{ start: 0.2, end: 1.8, x: 320, y: 180, scale: 1.5 }]),
    );

    const made = cli.ok('run', 'video.zoom', '--source', source, '--zooms', 'work/zooms.json');

    expect(verdicts(made)['duration']).toBe('pass');
    expect(settingsOf(made['asset_id'] as string)).toMatchObject({
      encoder: 'libx264',
      encoder_fallback: expect.stringMatching(/^the h264_nvenc_missing encode failed: /),
    });
  });
});

describe('mycs run scene.detect', SLOW, () => {
  it('lists the shots between hard cuts', () => {
    startRun();
    const source = add(threeShots());

    const made = cli.ok('run', 'scene.detect', '--source', source);

    expect(made).toMatchObject({ type: 'text', checks: [] });
    const list = JSON.parse(readFileSync(join(project, made['path'] as string), 'utf8')) as {
      shots: { index: number; start: number; end: number }[];
    };
    expect(list.shots.map((shot) => [shot.index, shot.start, shot.end])).toEqual([
      [0, 0, 2],
      [1, 2, 4],
      [2, 4, 6],
    ]);
  });
});

describe('mycs run video.search', SLOW, () => {
  it('finds a phrase in the transcript and a shot by its frame score, best first', () => {
    startRun();
    const source = add(threeShots());
    const shots = cli.ok('run', 'scene.detect', '--source', source)['asset_id'] as string;
    const transcript = addJson('sources/transcript.json', {
      language: 'en',
      duration_s: 6,
      segments: [
        { start: 0, end: 2, text: 'Here is the test card.', words: [] },
        { start: 2.2, end: 3.8, text: 'Now a calm blue sky.', words: [] },
        { start: 4, end: 6, text: 'And a fractal at the end.', words: [] },
      ],
    });
    // One frame per shot middle: 1 s, 3 s and 5 s; only the blue shot scores as a match.
    env = { ...env, MYCS_FAKE_FRAME_SCORES: JSON.stringify([0.12, 0.31, 0.15]) };

    const made = cli.ok(
      ...['run', 'video.search', '--source', source, '--query', 'blue sky'],
      ...['--transcript', transcript, '--shots', shots],
    );

    const found = JSON.parse(readFileSync(join(project, made['path'] as string), 'utf8')) as {
      hits: unknown[];
    };
    expect(found.hits).toEqual([
      { start: 2.2, end: 3.8, score: 1, by: 'speech', match: 'Now a calm blue sky.' },
      { start: 2, end: 4, score: 0.31, by: 'picture', match: 'frame at 3 s' },
    ]);
    expect(settingsOf(made['asset_id'] as string)).toMatchObject({ hits: 2 });
  });
});
