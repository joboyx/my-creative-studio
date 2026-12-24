import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captionPlan, readAssets, readEvents } from '../src/core/index.js';
import { WITH_BUDGET, approveFinal, cliRunner, outputEvents } from './cli/bundle.js';
import { ffprobe, makeSource, seedMachineEncoder, talk } from './cli/media.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The caption and delivery tools run the real ffmpeg, ffprobe and resvg (through the bundle users
 * run) on media made here with lavfi and a transcript written here; no media file is committed.
 */

let project: string;
let home: string;

beforeEach(() => {
  project = makeTempDir('mycs-captions-');
  home = makeTempDir('mycs-home-');
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({ project: () => project, home: () => home });

function word(text: string, start: number, end: number) {
  return { start, end, word: ` ${text}`, prob: 0.9 };
}

/*
 * Speech over 8 s of source, cut at 1–7 s. "Hi" ends before the cut and "Bye." starts after it.
 * On the clip timeline: "Short clips need" 0.6–1.65 s (held over the 0.05 s gap), "clear
 * captions." 1.65–2.5 s, nothing at 2.5–3.4 s, "Every word lights up." 3.4–4.8 s, nothing at
 * 4.8–5.2 s, "Go." 5.2–6.0 s (spoken 0.1 s, held to the 0.8 s minimum at the clip end).
 */
const SPEECH = {
  language: 'en',
  duration_s: 8,
  segments: [
    { start: 0.2, end: 0.6, text: 'Hi', words: [word('Hi', 0.2, 0.6)] },
    {
      start: 1.6,
      end: 3.5,
      text: 'Short clips need clear captions.',
      words: [
        word('Short', 1.6, 1.9),
        word('clips', 1.95, 2.3),
        word('need', 2.35, 2.6),
        word('clear', 2.65, 2.95),
        word('captions.', 3.0, 3.5),
      ],
    },
    {
      start: 4.4,
      end: 5.8,
      text: 'Every word lights up.',
      words: [
        word('Every', 4.4, 4.7),
        word('word', 4.75, 5.0),
        word('lights', 5.05, 5.4),
        word('up.', 5.45, 5.8),
      ],
    },
    { start: 6.2, end: 6.3, text: 'Go.', words: [word('Go.', 6.2, 6.3)] },
    { start: 7.2, end: 7.6, text: 'Bye.', words: [word('Bye.', 7.2, 7.6)] },
  ],
};

/**
 * Starts a quick run, adds an 8 s source (the talk test pattern unless `makeVideo` makes another)
 * and a transcript of it, and cuts the clip at 1–7 s as a take of `clip-1`; returns the asset ids.
 */
function prepare(
  speech: unknown = SPEECH,
  makeVideo: () => string = () => talk(project),
): { clip: string; transcript: string } {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Captioned clip', '--size', 'quick', ...WITH_BUDGET);
  const source = cli.ok(
    'asset',
    'add',
    makeVideo(),
    '--licence',
    'public-domain',
    '--source',
    'lavfi',
  )['asset_id'] as string;
  writeFileSync(join(project, 'sources', 'talk.json'), JSON.stringify(speech));
  const transcript = cli.ok(
    'asset',
    'add',
    'sources/talk.json',
    '--licence',
    'public-domain',
    '--source',
    'written for the test',
  )['asset_id'] as string;
  const clip = cli.ok(
    'run',
    'video.cut',
    '--source',
    source,
    '--in',
    '1',
    '--out',
    '7',
    '--slot',
    'clip-1',
  )['asset_id'] as string;
  return { clip, transcript };
}

function verdicts(contract: Record<string, unknown>): Record<string, string> {
  const checks = contract['checks'] as { name: string; verdict: string }[];
  return Object.fromEntries(checks.map((check) => [check.name, check.verdict]));
}

function checkData(asset: string): Record<string, Record<string, unknown>> {
  const checks = readEvents(project)
    .filter((event) => event.type === 'check')
    .map((event) => event.data as Record<string, unknown>)
    .filter((data) => data['asset'] === asset);
  return Object.fromEntries(checks.map((check) => [check['name'], check]));
}

/**
 * The RGB pixels of one area of the frame at `at` seconds of a project video.
 */
function area(path: string, at: number, box: { x: number; y: number; w: number; h: number }) {
  return execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-ss',
      String(at),
      '-i',
      join(project, path),
      '-frames:v',
      '1',
      '-vf',
      `crop=${box.w}:${box.h}:${box.x}:${box.y},format=rgb24`,
      '-f',
      'rawvideo',
      '-',
    ],
    // One RGB frame area can pass the 1 MB default.
    { maxBuffer: 16 * 1024 * 1024 },
  );
}

/**
 * The mean difference per colour value between two videos in one area at one time.
 */
function difference(a: string, b: string, at: number, box: Parameters<typeof area>[2]): number {
  const one = area(a, at, box);
  const two = area(b, at, box);
  let sum = 0;
  for (let index = 0; index < one.length; index++) sum += Math.abs(one[index]! - two[index]!);
  return sum / one.length;
}

/**
 * The number of video frames of a project file, counted by decoding it.
 */
function frameCount(path: string): number {
  return Number(
    execFileSync(
      'ffprobe',
      [
        ...['-v', 'error', '-select_streams', 'v:0', '-count_frames'],
        ...['-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', join(project, path)],
      ],
      { encoding: 'utf8' },
    ).trim(),
  );
}

// The caption band: the full width of the frame around the caption baseline (70% of 1920).
const BAND = { x: 0, y: 1260, w: 1080, h: 120 };

// Each test cuts, draws and encodes 1080x1920 video several times; next to the other test files
// that takes up to 45 s on a slow Windows runner.
const MEDIA = { timeout: 90_000 };

describe('mycs run captions.make', MEDIA, () => {
  it('plans short lines on the clip timeline inside the safe zone, from a video.cut clip', () => {
    const { clip, transcript } = prepare();

    const contract = cli.ok('run', 'captions.make', '--clip', clip, '--transcript', transcript);

    expect(contract).toMatchObject({
      path: expect.stringMatching(/^assets\/captions\.plan\/as_\w+\.json$/),
      type: 'text',
      parents: [clip, transcript],
    });
    expect(verdicts(contract)).toEqual({
      within_clip: 'pass',
      min_on_screen: 'pass',
      chars_per_line: 'pass',
      safe_zone: 'pass',
    });
    const plan = captionPlan.parse(
      JSON.parse(readFileSync(join(project, contract['path'] as string), 'utf8')),
    );
    expect(plan).toMatchObject({ clip, transcript, source_in_s: 1, source_out_s: 7 });
    expect(plan.lines.map(({ start, end, text }) => ({ start, end, text }))).toEqual([
      // 32 characters make two even lines, not 22 and 9.
      { start: 0.6, end: 1.65, text: 'Short clips need' },
      { start: 1.65, end: 2.5, text: 'clear captions.' },
      { start: 3.4, end: 4.8, text: 'Every word lights up.' },
      { start: 5.2, end: 6, text: 'Go.' },
    ]);
    expect(plan.lines[2]?.words).toEqual([
      { start: 3.4, end: 3.7, word: 'Every' },
      { start: 3.75, end: 4, word: 'word' },
      { start: 4.05, end: 4.4, word: 'lights' },
      { start: 4.45, end: 4.8, word: 'up.' },
    ]);
    // The safe zone of social-9x16 on 1080x1920: 6% left, 12% right, 14% top, 20% bottom.
    expect(plan.safe_zone).toEqual({ x: 64.8, y: 268.8, width: 885.6, height: 1267.2 });
    for (const line of plan.lines) {
      expect(line.box.x).toBeGreaterThanOrEqual(64.8);
      expect(line.box.x + line.box.width).toBeLessThanOrEqual(950.4);
      expect(line.box.width).toBeGreaterThan(100);
    }
    expect(checkData(contract['asset_id'] as string)['chars_per_line']).toMatchObject({
      value: 21,
      threshold: 24,
    });
  });

  it('shows a fast sentence that no one-row split can hold as one caption of two rows', () => {
    /*
     * Word times of a fast spoken sentence: the next sentence starts 1.57 s after "They", so two
     * one-row lines cannot both show 0.8 s, and the 25 characters do not fit one row of 24.
     */
    const { clip, transcript } = prepare({
      language: 'en',
      duration_s: 8,
      segments: [
        {
          start: 2.9,
          end: 4.06,
          text: 'They are caused by water.',
          words: [
            word('They', 2.9, 3.08),
            word('are', 3.08, 3.22),
            word('caused', 3.22, 3.52),
            word('by', 3.52, 3.76),
            word('water.', 3.76, 4.06),
          ],
        },
        {
          start: 4.47,
          end: 5.6,
          text: 'Rivers scour the ground.',
          words: [
            word('Rivers', 4.47, 4.8),
            word('scour', 4.8, 5.1),
            word('the', 5.1, 5.25),
            word('ground.', 5.25, 5.6),
          ],
        },
      ],
    });

    const contract = cli.ok('run', 'captions.make', '--clip', clip, '--transcript', transcript);

    expect(verdicts(contract)).toEqual({
      within_clip: 'pass',
      min_on_screen: 'pass',
      chars_per_line: 'pass',
      safe_zone: 'pass',
    });
    const plan = captionPlan.parse(
      JSON.parse(readFileSync(join(project, contract['path'] as string), 'utf8')),
    );
    expect(
      plan.lines.map(({ start, end, text, breaks }) => ({ start, end, text, breaks })),
    ).toEqual([
      // Rows "They are caused" and "by water."; on screen from "They" to the end of "water.".
      { start: 1.9, end: 3.06, text: 'They are caused by water.', breaks: [3] },
      { start: 3.47, end: 4.6, text: 'Rivers scour the ground.', breaks: [] },
    ]);
    // The two rows stack: the caption is about twice as tall as a one-row line.
    const [rows, row] = plan.lines.map((line) => line.box.height);
    expect(rows! / row!).toBeGreaterThan(1.8);
    expect(checkData(contract['asset_id'] as string)['chars_per_line']).toMatchObject({
      value: 24,
      evidence: 'longest row "Rivers scour the ground."',
    });
  });

  it('fails the line checks for a word too long for a line, cut short by the clip end', () => {
    const { clip, transcript } = prepare({
      language: 'en',
      duration_s: 8,
      segments: [
        {
          start: 6.5,
          end: 6.9,
          text: 'Supercalifragilisticexpialidocious',
          words: [word('Supercalifragilisticexpialidocious', 6.5, 6.9)],
        },
      ],
    });

    const contract = cli.ok('run', 'captions.make', '--clip', clip, '--transcript', transcript);

    expect(verdicts(contract)).toEqual({
      within_clip: 'pass',
      min_on_screen: 'fail',
      chars_per_line: 'fail',
      safe_zone: 'fail',
    });
    const checks = checkData(contract['asset_id'] as string);
    // The word starts at 5.5 s of a 6 s clip, so it can show only 0.5 s.
    expect(checks['min_on_screen']).toMatchObject({ value: 0.5, threshold: 0.8 });
    expect(checks['chars_per_line']).toMatchObject({ value: 34, threshold: 24 });
  });

  it('records nothing when the transcript has no words inside the clip', () => {
    const { clip, transcript } = prepare({
      language: 'en',
      duration_s: 8,
      segments: [{ start: 0.1, end: 0.5, text: 'Hi', words: [word('Hi', 0.1, 0.5)] }],
    });
    const before = outputEvents(project).length;

    const result = cli.json('run', 'captions.make', '--clip', clip, '--transcript', transcript);

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: 'the transcript has no words between 1 and 7 s of the source',
    });
    expect(outputEvents(project)).toHaveLength(before);
  });
});

/**
 * Prepares the clip (from the given speech and source), makes its plan and burns it as version 1
 * of `clip-1`.
 */
function burned(
  makeVideo?: () => string,
  speech: unknown = SPEECH,
): {
  clip: string;
  clipPath: string;
  plan: string;
  contract: Record<string, unknown>;
} {
  const { clip, transcript } = prepare(speech, makeVideo);
  const plan = cli.ok('run', 'captions.make', '--clip', clip, '--transcript', transcript)[
    'asset_id'
  ] as string;
  const contract = cli.ok(
    'run',
    'captions.burn',
    '--clip',
    clip,
    '--plan',
    plan,
    '--deliverable',
    'clip-1',
  );
  return { clip, clipPath: `assets/video.edit/${clip}.mp4`, plan, contract };
}

describe('mycs run captions.burn', MEDIA, () => {
  it('draws the captions only while a line is on screen, as the next version of the deliverable', () => {
    const { clip, clipPath, plan, contract } = burned();

    expect(contract).toMatchObject({
      path: expect.stringMatching(/^assets\/video\.captions\/as_\w+\.mp4$/),
      type: 'video',
      parents: [clip, plan],
      version: { deliverable: 'clip-1', version: 1, path: 'renders/clip-1/v1.mp4' },
    });
    expect(verdicts(contract)).toEqual({
      duration: 'pass',
      size: 'pass',
      captions_visible: 'pass',
      within_clip: 'pass',
      min_on_screen: 'pass',
      chars_per_line: 'pass',
      safe_zone: 'pass',
    });
    expect(outputEvents(project).at(-1)).toMatchObject({
      type: 'version.add',
      by: 'studio',
      data: { deliverable: 'clip-1', version: 1, asset: contract['asset_id'] },
    });
    const render = 'renders/clip-1/v1.mp4';
    expect(readFileSync(join(project, render))).toEqual(
      readFileSync(join(project, contract['path'] as string)),
    );
    const probe = ffprobe(project, render);
    expect(probe.streams.map((s) => [s.codec_type, s.codec_name, s.width, s.height])).toEqual([
      ['video', 'h264', 1080, 1920],
      ['audio', 'aac', undefined, undefined],
    ]);
    const clipDuration = Number(ffprobe(project, clipPath).format.duration);
    expect(Math.abs(Number(probe.format.duration) - clipDuration)).toBeLessThanOrEqual(1 / 30);

    // On screen: "Short clips need", "Every word lights up." and "Go." (held past its word; a
    // short word, so the middle of the band).
    for (const at of [1.0, 4.0]) expect(difference(clipPath, render, at, BAND)).toBeGreaterThan(10);
    const middle = { x: 440, y: BAND.y, w: 200, h: BAND.h };
    expect(difference(clipPath, render, 5.8, middle)).toBeGreaterThan(10);
    // Off screen: before the first word and in the gaps between lines.
    for (const at of [0.2, 3.1, 5.0])
      expect(difference(clipPath, render, at, BAND)).toBeLessThan(2);
    // Outside the band the frame is the clip, also while a caption shows.
    expect(difference(clipPath, render, 1.0, { x: 0, y: 300, w: 1080, h: 600 })).toBeLessThan(2);
  });

  it('keeps the frame count of a whole-frame cut, so its duration check passes', () => {
    /*
     * A cut of 5.9 s at 30 fps is 177 whole frames. The caption layer used to add one frame past
     * the clip end (177 to 178), and the duration check then failed on a longer cut.
     */
    const { transcript } = prepare();
    const source = (
      readEvents(project).find((event) => event.type === 'asset.add')?.data as { asset: string }
    ).asset;
    const clip = cli.ok(
      'run',
      'video.cut',
      '--source',
      source,
      '--in',
      '1.1',
      '--out',
      '7',
      '--slot',
      'clip-2',
    )['asset_id'] as string;
    const plan = cli.ok('run', 'captions.make', '--clip', clip, '--transcript', transcript)[
      'asset_id'
    ] as string;

    const contract = cli.ok(
      'run',
      'captions.burn',
      '--clip',
      clip,
      '--plan',
      plan,
      '--deliverable',
      'clip-2',
    );

    expect(verdicts(contract)['duration']).toBe('pass');
    expect(frameCount(`assets/video.edit/${clip}.mp4`)).toBe(177);
    expect(frameCount(contract['path'] as string)).toBe(177);
    expect(checkData(contract['asset_id'] as string)['duration']).toMatchObject({
      value: 5.9,
      threshold: 5.9,
    });
  });

  it('puts the spoken word on an accent pill that moves with the speech', () => {
    // A black source, so every yellow pixel is the pill.
    const { contract } = burned(() =>
      makeSource(
        project,
        'black.mp4',
        8,
        ['color=black:size=1280x720:rate=30:duration=8'],
        '[0:v]null[v]',
      ),
    );
    const render = (contract['version'] as { path: string }).path;

    // The yellow (#FFD60A) pixels of the band, and their mean x.
    const pill = (at: number) => {
      const pixels = area(render, at, BAND);
      let count = 0;
      let sumX = 0;
      for (let index = 0; index < pixels.length; index += 3) {
        const [r, g, b] = [pixels[index]!, pixels[index + 1]!, pixels[index + 2]!];
        if (r > 200 && g > 170 && b < 90) {
          count += 1;
          sumX += (index / 3) % BAND.w;
        }
      }
      return { count, x: count === 0 ? 0 : sumX / count };
    };

    // "Short" is spoken at 0.6–0.9 s, "need" at 1.35–1.6 s: the first and the last word of the line.
    const first = pill(0.75);
    const last = pill(1.45);
    expect(first.count).toBeGreaterThan(2000);
    expect(last.count).toBeGreaterThan(2000);
    expect(last.x - first.x).toBeGreaterThan(200);
    // Between lines there is no pill.
    expect(pill(3.1).count).toBe(0);
  });

  it('records the line checks on the version, so a line that flashes by blocks delivery', () => {
    // The only line, "One two.", starts 0.5 s before the clip ends: it has no neighbour to join
    // and can show only 0.5 s (5.5–6.0 s on the clip).
    const { contract } = burned(undefined, {
      language: 'en',
      duration_s: 8,
      segments: [
        {
          start: 6.5,
          end: 6.9,
          text: 'One two.',
          words: [word('One', 6.5, 6.7), word('two.', 6.7, 6.9)],
        },
      ],
    });
    const version = contract['asset_id'] as string;

    expect(verdicts(contract)).toMatchObject({ captions_visible: 'pass', min_on_screen: 'fail' });
    const check = checkData(version)['min_on_screen'];
    expect(check).toMatchObject({
      value: 0.5,
      threshold: 0.8,
      evidence: 'shortest line "One two." at 5.5 s',
    });
    expect(cli.json('end')).toMatchObject({
      status: 3,
      json: {
        code: 'delivery_blocked',
        message: expect.stringContaining(`min_on_screen ${String(check?.['id'])} (fail)`),
      },
    });

    // Rejecting the version clears the run's blockers, but the rejected file still cannot ship.
    cli.ok('asset', 'status', version, 'reject');
    const deliver = cli.json(
      'run',
      'deliver.platform',
      '--source',
      version,
      '--platform',
      'reels',
      '--deliverable',
      'clip-1',
    );
    expect(deliver).toMatchObject({
      status: 3,
      json: {
        code: 'delivery_blocked',
        message: `${version} is rejected, and a rejected asset cannot be delivered. Fix what its checks found and make a new take or version, then deliver that.`,
      },
    });
    expect(existsSync(join(project, 'deliver', 'reels'))).toBe(false);
  });

  it('refuses a plan made for another clip and records nothing', () => {
    const { clip, transcript } = prepare();
    const plan = cli.ok('run', 'captions.make', '--clip', clip, '--transcript', transcript)[
      'asset_id'
    ] as string;
    const source = (
      readEvents(project).find((event) => event.type === 'asset.add')?.data as {
        asset: string;
      }
    ).asset;
    const other = cli.ok('run', 'video.cut', '--source', source, '--in', '0', '--out', '2')[
      'asset_id'
    ] as string;
    const before = outputEvents(project).length;

    const result = cli.json(
      'run',
      'captions.burn',
      '--clip',
      other,
      '--plan',
      plan,
      '--deliverable',
      'clip-1',
    );

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: `the caption plan ${plan} was made for ${clip}, not for ${other}`,
    });
    expect(outputEvents(project)).toHaveLength(before);
    expect(existsSync(join(project, 'renders', 'clip-1'))).toBe(false);
  });
});

function readPlanFile(contract: Record<string, unknown>) {
  return captionPlan.parse(
    JSON.parse(readFileSync(join(project, contract['path'] as string), 'utf8')),
  );
}

function settingsOf(asset: string): Record<string, unknown> | undefined {
  return readAssets(project).find((record) => record.id === asset)?.made.settings;
}

// The safe zone of social-9x16 on 1080x1920 runs from y 268.8 to 1536.
const SAFE_TOP = 268.8;
const SAFE_BOTTOM = 1536;

describe('the caption position', MEDIA, () => {
  it('puts the captions at the top edge of the safe zone and records the position', () => {
    const { clip, transcript } = prepare();

    const contract = cli.ok(
      'run',
      'captions.make',
      '--clip',
      clip,
      '--transcript',
      transcript,
      '--position',
      'top',
    );

    expect(verdicts(contract)['safe_zone']).toBe('pass');
    const plan = readPlanFile(contract);
    expect(plan.position).toBe('top');
    expect(Math.min(...plan.lines.map((line) => line.box.y))).toBeCloseTo(SAFE_TOP, 2);
    expect(settingsOf(contract['asset_id'] as string)).toMatchObject({ position: 'top' });
    expect(checkData(contract['asset_id'] as string)['safe_zone']).toMatchObject({
      evidence: 'every line is drawn inside the safe zone (captions at top)',
    });
  });

  it('centres the captions in the safe zone for middle and 0.5, and keeps bottom where it was', () => {
    const { clip, transcript } = prepare();
    const make = (...position: string[]) =>
      readPlanFile(
        cli.ok('run', 'captions.make', '--clip', clip, '--transcript', transcript, ...position),
      );

    const middle = make('--position', 'middle');
    const half = make('--position', '0.5');
    const bottom = make();

    const band = (plan: typeof middle) => ({
      top: Math.min(...plan.lines.map((line) => line.box.y)),
      bottom: Math.max(...plan.lines.map((line) => line.box.y + line.box.height)),
    });
    const centre = band(middle);
    expect(centre.top - SAFE_TOP).toBeCloseTo(SAFE_BOTTOM - centre.bottom, 1);
    expect(half.lines.map((line) => line.box)).toEqual(middle.lines.map((line) => line.box));
    expect(half.position).toBe(0.5);
    // The default: the last row's baseline at 70% of 1920.
    expect(bottom.position).toBe('bottom');
    expect(bottom.style.baseline_y).toBe(1344);
    expect(band(bottom).bottom).toBeLessThanOrEqual(SAFE_BOTTOM);
  });

  it('refuses a position outside the safe zone and records nothing', () => {
    const { clip, transcript } = prepare();
    const before = outputEvents(project).length;

    for (const position of ['1.5', 'left', '2']) {
      const result = cli.json(
        'run',
        'captions.make',
        '--clip',
        clip,
        '--transcript',
        transcript,
        '--position',
        position,
      );
      expect(result.status, position).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: `--position ${position} is not a caption position`,
      });
    }
    expect(outputEvents(project)).toHaveLength(before);
  });

  it('moves the captions of a plan when captions.burn gets --position, and records it', () => {
    const { clip, transcript } = prepare();
    const plan = cli.ok('run', 'captions.make', '--clip', clip, '--transcript', transcript)[
      'asset_id'
    ] as string;
    const clipPath = `assets/video.edit/${clip}.mp4`;

    const contract = cli.ok(
      'run',
      'captions.burn',
      '--clip',
      clip,
      '--plan',
      plan,
      '--deliverable',
      'clip-1',
      '--position',
      'top',
    );

    expect(verdicts(contract)).toMatchObject({ captions_visible: 'pass', safe_zone: 'pass' });
    expect(settingsOf(contract['asset_id'] as string)).toMatchObject({ position: 'top' });
    const render = (contract['version'] as { path: string }).path;
    // "Short clips need" shows at 1.0 s: drawn in the top band, not in the bottom band.
    const top = { x: 0, y: 268, w: 1080, h: 140 };
    expect(difference(clipPath, render, 1.0, top)).toBeGreaterThan(10);
    expect(difference(clipPath, render, 1.0, BAND)).toBeLessThan(2);
  });
});

describe('the encoder of captions.burn', MEDIA, () => {
  it('records libx264 and the reason when the hardware encoder of this machine fails', () => {
    // An encoder ffmpeg cannot open here, so the hardware encode fails and libx264 runs.
    seedMachineEncoder(home, 'h264_nvenc_missing');

    const { contract } = burned();

    expect(verdicts(contract)).toMatchObject({ duration: 'pass', captions_visible: 'pass' });
    expect(settingsOf(contract['asset_id'] as string)).toMatchObject({
      position: 'bottom',
      encoder: 'libx264',
      encoder_fallback: expect.stringMatching(/^the h264_nvenc_missing encode failed: /),
    });
  });
});

/**
 * The integrated loudness (LUFS) and true peak (dBTP) of a project file, as ffmpeg's EBU R128
 * meter reads them.
 */
function meter(path: string): { lufs: number; peak: number } {
  const { stderr } = spawnSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-nostats',
      '-i',
      join(project, path),
      '-af',
      'ebur128=peak=true',
      '-f',
      'null',
      '-',
    ],
    { encoding: 'utf8' },
  );
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'));
  return {
    lufs: Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]),
    peak: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1]),
  };
}

describe('mycs run deliver.platform', MEDIA, () => {
  it('refuses with delivery_blocked while a check blocks, and delivers the preset after', () => {
    const { contract } = burned();
    const version = contract['asset_id'] as string;
    const failed = cli.ok(
      'check',
      'record',
      '--asset',
      version,
      '--kind',
      'looked',
      '--name',
      'framing',
      '--verdict',
      'fail',
    );
    approveFinal(cli);
    const before = outputEvents(project).length;

    const refused = cli.json(
      'run',
      'deliver.platform',
      '--source',
      version,
      '--platform',
      'reels',
      '--deliverable',
      'clip-1',
    );

    expect(refused).toMatchObject({
      status: 3,
      json: {
        refused: true,
        code: 'delivery_blocked',
        message: expect.stringContaining(
          `Checks block delivery, so no file can be delivered: framing ${String(failed['check'])} (fail).`,
        ),
      },
    });
    expect(outputEvents(project)).toHaveLength(before);
    expect(existsSync(join(project, 'deliver', 'reels'))).toBe(false);

    cli.ok(
      'check',
      'record',
      '--id',
      String(failed['check']),
      '--asset',
      version,
      '--kind',
      'looked',
      '--name',
      'framing',
      '--verdict',
      'pass',
    );
    // The user approved the version with a failed check: the new verdict needs the user's pass.
    expect(
      cli.json(
        ...['run', 'deliver.platform', '--source', version, '--platform', 'reels'],
        ...['--deliverable', 'clip-1'],
      ),
    ).toMatchObject({ status: 3, json: { code: 'final_stale' } });
    approveFinal(cli);
    const delivered = cli.ok(
      'run',
      'deliver.platform',
      '--source',
      version,
      '--platform',
      'reels',
      '--deliverable',
      'clip-1',
    );

    expect(delivered).toMatchObject({
      path: expect.stringMatching(/^assets\/deliver\.platform\/as_\w+\.mp4$/),
      parents: [version],
      delivered: 'deliver/reels/clip-1.mp4',
    });
    expect(verdicts(delivered)).toEqual({
      size: 'pass',
      duration: 'pass',
      fps: 'pass',
      video: 'pass',
      audio: 'pass',
      loudness: 'pass',
      true_peak: 'pass',
      encoder: 'pass',
    });
    const file = 'deliver/reels/clip-1.mp4';
    const probe = ffprobe(project, file);
    expect(
      probe.streams.map((s) => [s.codec_type, s.codec_name, s.width, s.height, s.sample_rate]),
    ).toEqual([
      ['video', 'h264', 1080, 1920, undefined],
      ['audio', 'aac', undefined, undefined, '48000'],
    ]);
    // The reels preset: at most 30 fps and 180 s; the 6 s clip keeps its length.
    expect(probe.streams[0]?.avg_frame_rate).toBe('30/1');
    expect(Math.abs(Number(probe.format.duration) - 6)).toBeLessThanOrEqual(1 / 30);
    // The tone was about -21.8 LUFS; the preset target is -14 ±1 LUFS with a peak under -1 dB.
    const { lufs, peak } = meter(file);
    expect(Math.abs(lufs + 14)).toBeLessThanOrEqual(1);
    expect(peak).toBeLessThanOrEqual(-1);
    expect(cli.json('end')).toMatchObject({ status: 0, json: { type: 'run.end' } });
  });

  // Two full deliveries: 32 s on the Ubuntu and macOS CI runners and 63 s on Windows, so 120 s.
  it('keeps a file that fails its spec checks out of the platform folder, and delivers a retry', () => {
    /*
     * A target the ceiling makes unreachable: a sine with its true peak under -8.5 dBTP is at most
     * about -12 LUFS, far from -5 (loudnorm then gives up the peak too, so true_peak may fail).
     */
    const settings = join(home, 'settings.json');
    writeFileSync(
      settings,
      JSON.stringify({
        checks: { 'platform.reels.loudness_lufs': -5, 'platform.reels.true_peak_max_dbtp': -8.5 },
      }),
    );
    const { contract } = burned();
    const version = contract['asset_id'] as string;
    approveFinal(cli);
    const deliver = () =>
      cli.json(
        'run',
        'deliver.platform',
        '--source',
        version,
        '--platform',
        'reels',
        '--deliverable',
        'clip-1',
      );

    const blocked = deliver();

    // The encoded file is recorded with its checks, but ships nowhere.
    const added = readEvents(project)
      .filter((event) => event.type === 'asset.add')
      .at(-1)?.data as { asset: string };
    const loudness = checkData(added.asset)['loudness'];
    expect(loudness).toMatchObject({ threshold: '-5 ±1', verdict: 'fail' });
    // No deliver: it ships nowhere. The hash is the recorded file's.
    expect(added).toEqual({ asset: added.asset, hash: expect.stringMatching(/^sha256:/) });
    expect(blocked).toMatchObject({
      status: 3,
      json: {
        refused: true,
        code: 'delivery_blocked',
        message: expect.stringMatching(
          new RegExp(
            `^The file made for reels failed its checks, so it was not delivered to deliver/reels/clip-1\\.mp4: .*loudness ${String(loudness?.['id'])} \\(fail\\).*It is recorded as ${added.asset}, which ships nowhere\\.`,
          ),
        ),
      },
    });
    expect(existsSync(join(project, 'deliver', 'reels', 'clip-1.mp4'))).toBe(false);

    // With the shipped preset back, the same delivery goes through.
    writeFileSync(settings, JSON.stringify({ checks: {} }));
    const retry = deliver();
    expect(retry).toMatchObject({ status: 0, json: { delivered: 'deliver/reels/clip-1.mp4' } });
    expect(existsSync(join(project, 'deliver', 'reels', 'clip-1.mp4'))).toBe(true);
    expect(cli.json('end')).toMatchObject({ status: 0, json: { type: 'run.end' } });
  }, 120_000);

  it('reaches the loudness target of spiky, quiet audio under the true-peak ceiling', () => {
    cli.ok('init');
    cli.ok('run', 'start', '--title', 'Spiky audio', '--size', 'quick', ...WITH_BUDGET);
    /*
     * A quiet tone with a sharp burst every 0.5 s: about -24 LUFS with a true peak near -0.6
     * dBTP, so a linear gain to -14 LUFS would push the peaks about 10 dB over the ceiling.
     */
    const spiky = makeSource(
      project,
      'spiky.mp4',
      6,
      ['testsrc2=duration=6:size=1280x720:rate=30'],
      '[0:v]null[v]',
      "aevalsrc='0.04*sin(2*PI*220*t)+if(lt(mod(t,0.5),0.003),0.9*sin(2*PI*1500*t),0)':s=48000:d=6",
    );
    const before = meter(spiky);
    expect(before.lufs).toBeLessThan(-20);
    expect(before.peak).toBeGreaterThan(-2);
    const source = cli.ok('asset', 'add', spiky, '--licence', 'public-domain', '--source', 'lavfi')[
      'asset_id'
    ] as string;
    approveFinal(cli, source);

    const delivered = cli.ok(
      'run',
      'deliver.platform',
      '--source',
      source,
      '--platform',
      'reels',
      '--deliverable',
      'spiky',
    );

    expect(verdicts(delivered)).toMatchObject({ loudness: 'pass', true_peak: 'pass' });
    const { lufs, peak } = meter('deliver/reels/spiky.mp4');
    expect(Math.abs(lufs + 14)).toBeLessThanOrEqual(1);
    expect(peak).toBeLessThanOrEqual(-1);
  });

  it('limits the audio again when the AAC encode lifts its true peak over the ceiling', () => {
    cli.ok('init');
    cli.ok('run', 'start', '--title', 'Square bursts', '--size', 'quick', ...WITH_BUDGET);
    /*
     * A tone with a square-wave burst every 0.5 s. The limiter holds the bursts under the
     * ceiling, but the square edges ring after the resample and AAC's low pass: the first encode
     * measured about +0.6 dBTP against the -1 dBTP limit of reels.
     */
    const square = makeSource(
      project,
      'square.mp4',
      6,
      ['testsrc2=duration=6:size=1080x1920:rate=30'],
      '[0:v]null[v]',
      "aevalsrc='0.2*sin(2*PI*220*t)+if(lt(mod(t,0.5),0.05),0.8*sgn(sin(2*PI*300*t)),0)':s=48000:d=6",
    );
    const source = cli.ok(
      'asset',
      'add',
      square,
      '--licence',
      'public-domain',
      '--source',
      'lavfi',
    )['asset_id'] as string;
    approveFinal(cli, source);

    const delivered = cli.ok(
      'run',
      'deliver.platform',
      '--source',
      source,
      '--platform',
      'reels',
      '--deliverable',
      'square',
    );

    expect(verdicts(delivered)).toMatchObject({ loudness: 'pass', true_peak: 'pass' });
    /*
     * Only some FFmpeg versions lift the peak here. FFmpeg 8.1's AAC encode took the limited
     * bursts from -1.35 to -0.25 dBTP, so the audio is limited again; FFmpeg 9.1's keeps them at
     * -1.34 dBTP, so there is nothing to limit again. With 8.1, a missed second pass leaves the
     * peak over the ceiling, which the meter below catches.
     */
    const relimited = settingsOf(delivered['asset_id'] as string)?.['true_peak_relimited'];
    if (relimited !== undefined) {
      expect(relimited).toMatch(
        /^the AAC encode raised the true peak to -?[\d.]+ dBTP, over -1; limited again at -[\d.]+ dBTP \(\d passe?s?\), now -[\d.]+ dBTP$/,
      );
    }
    const { lufs, peak } = meter('deliver/reels/square.mp4');
    expect(Math.abs(lufs + 14)).toBeLessThanOrEqual(1);
    expect(peak).toBeLessThanOrEqual(-1);
  });

  it('keeps the audio as long as the source audio through the linear loudness pass', () => {
    cli.ok('init');
    cli.ok('run', 'start', '--title', 'Plain tone', '--size', 'quick', ...WITH_BUDGET);
    // A quiet steady tone: the gain to -14 LUFS keeps its peak far under the ceiling, so the
    // loudness pass is loudnorm's linear mode, which in ffmpeg 8 left a gap that made the audio
    // of this 3 s source 3.1 s long and failed the duration check.
    const tone = makeSource(
      project,
      'tone.mp4',
      3,
      ['testsrc2=duration=3:size=1080x1920:rate=30'],
      '[0:v]null[v]',
    );
    const source = cli.ok('asset', 'add', tone, '--licence', 'own', '--source', 'lavfi')[
      'asset_id'
    ] as string;
    approveFinal(cli, source);

    const delivered = cli.ok(
      ...['run', 'deliver.platform', '--source', source, '--platform', 'reels'],
      ...['--deliverable', 'tone'],
    );

    expect(verdicts(delivered)).toMatchObject({ duration: 'pass', loudness: 'pass' });
    const audioOf = (path: string) =>
      Number(ffprobe(project, path).streams.find((s) => s.codec_type === 'audio')?.duration);
    // Within one video frame of the source audio, as the duration check allows.
    expect(Math.abs(audioOf('deliver/reels/tone.mp4') - audioOf(tone))).toBeLessThanOrEqual(1 / 30);
  });

  it('never replaces a delivered file and names the presets for an unknown platform', () => {
    const { contract } = burned();
    const version = contract['asset_id'] as string;
    approveFinal(cli);
    const deliver = (platform: string) =>
      cli.json(
        'run',
        'deliver.platform',
        '--source',
        version,
        '--platform',
        platform,
        '--deliverable',
        'clip-1',
      );

    expect(deliver('shorts').status).toBe(0);
    const again = deliver('shorts');
    const unknown = deliver('vine');

    expect(again).toMatchObject({ status: 3, json: { code: 'already_delivered' } });
    expect(again.json?.['message']).toMatch(/^deliver\/shorts\/clip-1\.mp4 exists: /);
    expect(existsSync(join(project, 'deliver', 'superseded'))).toBe(false);
    expect(unknown.status).toBe(1);
    expect(JSON.parse(unknown.stderr)).toEqual({
      error: '--platform vine is not a platform preset',
      hint: 'use --platform reels|shorts|tiktok, or several joined with commas',
    });
  });
});

/**
 * The SHA-256 of the packets of one stream (`v` or `a`) of a project file: the same for a stream
 * copied as it is, different for one encoded again.
 */
function streamHash(path: string, stream: 'v' | 'a'): string {
  return execFileSync(
    'ffmpeg',
    [
      ...['-v', 'error', '-i', join(project, path), '-map', `0:${stream}:0`, '-c', 'copy'],
      ...['-f', 'hash', '-hash', 'sha256', '-'],
    ],
    { encoding: 'utf8' },
  ).trim();
}

/**
 * A 6 s 1080x1920 clip at 30 fps that meets the spec of every shipped preset: H.264 well under
 * the 8000 kbit/s cap of reels, and AAC at 48 kHz with a 1 kHz tone at about -14 LUFS (the lavfi
 * sine is -18 dBFS, about -21 LUFS in mono; 7 dB up) and a true peak near -11 dBTP. With `audio`,
 * another sound.
 */
function specClip(
  name: string,
  audio = 'sine=frequency=1000:sample_rate=48000:duration=6,volume=7dB',
) {
  return makeSource(
    project,
    name,
    6,
    ['testsrc2=duration=6:size=1080x1920:rate=30'],
    '[0:v]null[v]',
    audio,
  );
}

describe(
  'deliver.platform copies what meets the spec, once for platforms that share it',
  MEDIA,
  () => {
    /**
     * A quick run whose brief promises clip-1 for tiktok, reels and shorts; the plan gate passed.
     */
    function plannedRun(): void {
      cli.ok('init');
      cli.ok(
        ...['run', 'start', '--title', 'Clips', '--size', 'quick'],
        ...['--budget', '5', '--gates', 'checkpoints', '--by', 'user'],
      );
      writeFileSync(
        join(project, 'work', 'brief.json'),
        JSON.stringify({ goal: 'One clip', platforms: ['tiktok', 'reels', 'shorts'] }),
      );
      cli.ok('doc', 'put', 'brief', 'brief', '--file', 'work/brief.json');
      writeFileSync(
        join(project, 'work', 'plan.json'),
        JSON.stringify({
          rows: [{ id: 'clip-1', title: 'The claim', in_s: 0, out_s: 6, hook: 'A', why: 'B' }],
        }),
      );
      cli.ok('doc', 'put', 'storyboard', 'plan', '--file', 'work/plan.json');
      cli.ok('gate', 'open', 'storyboard', '--title', 'Cut this clip?');
      if (cli.ok('status', '--json')['waiting'] !== undefined) {
        cli.json('gate', 'resolve', 'storyboard', 'approve', '--by', 'user');
      }
    }

    it('copies a clip that meets every spec into one file, delivered for each platform', () => {
      plannedRun();
      const clip = specClip('clip.mp4');
      const source = cli.ok('asset', 'add', clip, '--licence', 'own', '--source', 'lavfi')[
        'asset_id'
      ] as string;
      approveFinal(cli, source);

      const delivered = cli.ok(
        ...['run', 'deliver.platform', '--source', source],
        ...['--platform', 'tiktok,reels,shorts', '--deliverable', 'clip-1'],
      );

      const file = 'deliver/reels+shorts+tiktok/clip-1.mp4';
      expect(delivered).toMatchObject({ delivered: file });
      expect(Object.values(verdicts(delivered)).every((verdict) => verdict === 'pass')).toBe(true);
      // No encode: both streams are the source's packets.
      expect(streamHash(file, 'v')).toBe(streamHash(clip, 'v'));
      expect(streamHash(file, 'a')).toBe(streamHash(clip, 'a'));
      const settings = settingsOf(delivered['asset_id'] as string);
      expect(settings).toMatchObject({
        video_stream: 'copied',
        audio_stream: 'copied',
        encoder: 'copy',
      });
      expect(settings).not.toHaveProperty('decoder');
      expect(checkData(delivered['asset_id'] as string)['encoder']).toMatchObject({
        value: 'copy',
        verdict: 'pass',
      });
      expect(
        readEvents(project)
          .filter((event) => event.type === 'asset.add')
          .at(-1)?.data,
      ).toMatchObject({
        deliver: {
          platform: 'reels+shorts+tiktok',
          deliverable: 'clip-1',
          platforms: ['tiktok', 'reels', 'shorts'],
        },
      });
      // The same platforms in another order name the same file.
      expect(
        cli.json(
          ...['run', 'deliver.platform', '--source', source],
          ...['--platform', 'shorts,tiktok,reels', '--deliverable', 'clip-1'],
        ),
      ).toMatchObject({ status: 3, json: { code: 'already_delivered' } });

      expect(cli.json('end')).toMatchObject({ status: 0 });
      const wrap = JSON.parse(readFileSync(join(project, 'wrap', 'r1.json'), 'utf8')) as {
        promise: { delivered: number; missing: number; items: unknown[] };
      };
      expect(wrap.promise).toMatchObject({
        delivered: 1,
        missing: 0,
        items: [
          {
            deliverable: 'clip-1',
            platforms: ['tiktok', 'reels', 'shorts'],
            files: [{ path: file, platforms: ['tiktok', 'reels', 'shorts'] }],
            state: 'delivered',
            not_exported: [],
          },
        ],
      });
    });

    it('encodes only the sound when only the sound is off spec, and copies the video', () => {
      cli.ok('init');
      cli.ok('run', 'start', '--title', 'Quiet clip', '--size', 'quick', ...WITH_BUDGET);
      // The lavfi sine at 44.1 kHz and about -21 LUFS: off the 48 kHz, -14 LUFS spec.
      const clip = specClip('quiet.mp4', 'sine=frequency=440:duration=6');
      const source = cli.ok('asset', 'add', clip, '--licence', 'own', '--source', 'lavfi')[
        'asset_id'
      ] as string;
      approveFinal(cli, source);

      const delivered = cli.ok(
        ...['run', 'deliver.platform', '--source', source],
        ...['--platform', 'reels', '--deliverable', 'quiet'],
      );

      const file = 'deliver/reels/quiet.mp4';
      expect(verdicts(delivered)).toMatchObject({
        audio: 'pass',
        loudness: 'pass',
        encoder: 'pass',
      });
      expect(streamHash(file, 'v')).toBe(streamHash(clip, 'v'));
      expect(streamHash(file, 'a')).not.toBe(streamHash(clip, 'a'));
      expect(settingsOf(delivered['asset_id'] as string)).toMatchObject({
        video_stream: 'copied',
        audio_stream: 'encoded',
        audio_off_spec: expect.stringMatching(
          /^audio aac 44100 Hz at [\d.]+ kbit\/s \(aac 48000 Hz/,
        ),
      });
      expect(Math.abs(meter(file).lufs + 14)).toBeLessThanOrEqual(1);
    });

    it('refuses one file for platforms whose specs conflict, and names the field', () => {
      writeFileSync(
        join(home, 'settings.json'),
        JSON.stringify({ checks: { 'platform.shorts.loudness_lufs': -16 } }),
      );
      cli.ok('init');
      cli.ok('run', 'start', '--title', 'Two targets', '--size', 'quick', ...WITH_BUDGET);
      const source = cli.ok(
        'asset',
        'add',
        specClip('clip.mp4'),
        '--licence',
        'own',
        '--source',
        'lavfi',
      )['asset_id'] as string;
      approveFinal(cli, source);

      const result = cli.json(
        ...['run', 'deliver.platform', '--source', source],
        ...['--platform', 'reels,shorts', '--deliverable', 'clip-1'],
      );

      expect(result.status).toBe(1);
      expect(JSON.parse(result.stderr)).toEqual({
        error:
          'reels and shorts need another loudness_lufs (-14 and -16), so one file cannot serve both',
        hint: 'deliver a file for each: one deliver.platform run per --platform',
      });
      expect(existsSync(join(project, 'deliver'))).toBe(true);
      expect(existsSync(join(project, 'deliver', 'reels+shorts'))).toBe(false);
    });
  },
);

describe('a delivery for platforms that a current file of the deliverable serves', MEDIA, () => {
  /**
   * Records a spec clip with an `hz` tone as the next version of clip-1; returns its asset id.
   * Each tone makes other bytes, so each version is its own file.
   */
  function clipVersion(hz: number): string {
    const clip = specClip(
      `clip-${hz}.mp4`,
      `sine=frequency=${hz}:sample_rate=48000:duration=6,volume=7dB`,
    );
    const asset = cli.ok('asset', 'add', clip, '--licence', 'own', '--source', 'lavfi')[
      'asset_id'
    ] as string;
    cli.ok('version', 'add', 'clip-1', '--asset', asset);
    return asset;
  }

  function startRun(): void {
    cli.ok('init');
    cli.ok('run', 'start', '--title', 'Clips', '--size', 'quick', ...WITH_BUDGET);
  }

  const deliver = (source: string, platforms: string) =>
    cli.json(
      ...['run', 'deliver.platform', '--source', source],
      ...['--platform', platforms, '--deliverable', 'clip-1'],
    );

  /**
   * Each delivered file of the run as the wrap report lists it: path, served platforms, and the
   * delivery that replaced it.
   */
  function deliveredFiles(): [string, string[], string | null][] {
    const report = cli.ok('wrap', '--json')['report'] as {
      delivered: { path: string; platforms: string[]; superseded_by: string | null }[];
    };
    return report.delivered.map((file) => [file.path, file.platforms, file.superseded_by]);
  }

  it('supersedes the file of one platform with a later passed version for that platform and more', () => {
    startRun();
    const v1 = clipVersion(1000);
    approveFinal(cli);
    const first = deliver(v1, 'reels').json ?? {};
    const old = readFileSync(join(project, 'deliver/reels/clip-1.mp4'));
    const v2 = clipVersion(1200);
    approveFinal(cli);

    const second = deliver(v2, 'tiktok,reels,shorts');

    const moved = `deliver/superseded/clip-1.${String(first['asset_id'])}.mp4`;
    const file = 'deliver/reels+shorts+tiktok/clip-1.mp4';
    expect(second).toMatchObject({
      status: 0,
      json: { delivered: file, superseded: [{ asset: first['asset_id'], path: moved }] },
    });
    expect(existsSync(join(project, 'deliver/reels/clip-1.mp4'))).toBe(false);
    expect(readFileSync(join(project, moved)).equals(old)).toBe(true);
    expect(deliveredFiles()).toEqual([
      [moved, ['reels'], second.json?.['asset_id']],
      [file, ['tiktok', 'reels', 'shorts'], null],
    ]);
  });

  it('refuses the same version again for a set that overlaps its current file, naming its folder', () => {
    startRun();
    const v1 = clipVersion(1000);
    approveFinal(cli);
    expect(deliver(v1, 'reels,shorts').status).toBe(0);

    const again = deliver(v1, 'reels,shorts,tiktok');

    expect(again).toMatchObject({ status: 3, json: { code: 'already_delivered' } });
    const message = String(again.json?.['message']);
    expect(message).toMatch(/^deliver\/reels\+shorts\/clip-1\.mp4 exists: it is clip-1 v1 already/);
    expect(message).toContain('the current clip-1 file in deliver/reels+shorts/ serves already');
    expect(message).toContain('--platform reels,shorts');
    // Nothing moved and nothing written.
    expect(existsSync(join(project, 'deliver/superseded'))).toBe(false);
    expect(existsSync(join(project, 'deliver/reels+shorts+tiktok'))).toBe(false);
    expect(deliveredFiles()).toEqual([
      ['deliver/reels+shorts/clip-1.mp4', ['reels', 'shorts'], null],
    ]);
  });

  it('delivers the same version for a set that does not overlap its current file', () => {
    startRun();
    const v1 = clipVersion(1000);
    approveFinal(cli);
    expect(deliver(v1, 'reels').status).toBe(0);

    const other = deliver(v1, 'shorts,tiktok');

    expect(other).toMatchObject({
      status: 0,
      json: { delivered: 'deliver/shorts+tiktok/clip-1.mp4' },
    });
    expect(other.json).not.toHaveProperty('superseded');
    expect(deliveredFiles()).toEqual([
      ['deliver/reels/clip-1.mp4', ['reels'], null],
      ['deliver/shorts+tiktok/clip-1.mp4', ['shorts', 'tiktok'], null],
    ]);
  });

  it('reads a supersede that an older log recorded as one object', () => {
    startRun();
    const v1 = clipVersion(1000);
    approveFinal(cli);
    const first = deliver(v1, 'reels').json ?? {};
    const v2 = clipVersion(1200);
    approveFinal(cli);
    const second = deliver(v2, 'reels').json ?? {};
    // Rewrite the supersede as a log from before the list held it: one object, not a list.
    const file = join(project, '.my-creative-studio', 'events.jsonl');
    const legacy = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((line) => {
        const event = JSON.parse(line) as { type: string; data: Record<string, unknown> };
        const supersedes = event.data['supersedes'];
        if (event.type !== 'asset.add' || !Array.isArray(supersedes)) return line;
        return JSON.stringify({ ...event, data: { ...event.data, supersedes: supersedes[0] } });
      });
    writeFileSync(file, `${legacy.join('\n')}\n`);
    rmSync(join(project, '.my-creative-studio', 'cache'), { recursive: true, force: true });

    expect(readEvents(project).findLast((event) => event.type === 'asset.add')?.data).toMatchObject(
      { supersedes: { asset: first['asset_id'] } },
    );
    expect(deliveredFiles()).toEqual([
      [`deliver/superseded/clip-1.${String(first['asset_id'])}.mp4`, ['reels'], second['asset_id']],
      ['deliver/reels/clip-1.mp4', ['reels'], null],
    ]);
  });
});
