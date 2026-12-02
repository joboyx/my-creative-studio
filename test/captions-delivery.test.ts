import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captionPlan, readEvents } from '../src/core/index.js';
import { cliRunner } from './cli/bundle.js';
import { ffprobe, talk } from './cli/media.js';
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
 * Starts a quick run, adds the talk source and a transcript of it, and cuts the clip at 1–7 s as
 * a take of `clip-1`; returns the asset ids.
 */
function prepare(speech: unknown = SPEECH): { clip: string; transcript: string } {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Captioned clip', '--size', 'quick');
  const source = cli.ok(
    'asset',
    'add',
    talk(project),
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

// The caption band: the full width of the frame around the caption baseline (70% of 1920).
const BAND = { x: 0, y: 1260, w: 1080, h: 120 };

// Each test cuts, draws and encodes 1080x1920 video several times; next to the other test files
// that takes longer than the 5 s default.
const MEDIA = { timeout: 60_000 };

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
    const before = readEvents(project).length;

    const result = cli.json('run', 'captions.make', '--clip', clip, '--transcript', transcript);

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: 'the transcript has no words between 1 and 7 s of the source',
    });
    expect(readEvents(project)).toHaveLength(before);
  });
});

/**
 * Prepares the clip, makes its plan and burns it as version 1 of `clip-1`.
 */
function burned(): {
  clip: string;
  clipPath: string;
  plan: string;
  contract: Record<string, unknown>;
} {
  const { clip, transcript } = prepare();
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
    });
    expect(readEvents(project).at(-1)).toMatchObject({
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

  it('lights the spoken word in the accent colour', () => {
    const { contract } = burned();
    const render = contract['version'] as { path: string };

    // The yellow (#FFD60A) pixels of the band: "need" is spoken at 1.35–1.6 s.
    const pixels = area(render.path, 1.45, BAND);
    let yellow = 0;
    for (let index = 0; index < pixels.length; index += 3) {
      const [r, g, b] = [pixels[index]!, pixels[index + 1]!, pixels[index + 2]!];
      if (r > 200 && g > 170 && b < 90) yellow += 1;
    }
    expect(yellow).toBeGreaterThan(300);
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
    const before = readEvents(project).length;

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
    expect(readEvents(project)).toHaveLength(before);
    expect(existsSync(join(project, 'renders', 'clip-1'))).toBe(false);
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
    const before = readEvents(project).length;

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
          `Checks block delivery, so no file can be delivered to a platform: framing ${String(failed['check'])} (fail).`,
        ),
      },
    });
    expect(readEvents(project)).toHaveLength(before);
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

  it('never replaces a delivered file and names the presets for an unknown platform', () => {
    const { contract } = burned();
    const version = contract['asset_id'] as string;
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

    expect(again.status).toBe(1);
    expect(JSON.parse(again.stderr)).toMatchObject({
      error: 'deliver/shorts/clip-1.mp4 exists: a delivered file is never replaced',
    });
    expect(unknown.status).toBe(1);
    expect(JSON.parse(unknown.stderr)).toEqual({
      error: '--platform vine is not a platform preset',
      hint: 'use --platform reels|shorts|tiktok',
    });
  });
});
