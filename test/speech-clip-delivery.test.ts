import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { readEvents } from '../src/core/index.js';
import { WITH_BUDGET, approveFinal, cliRunner } from './cli/bundle.js';
import { makeSource } from './cli/media.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * A clip of speech through the whole free path, as the clips workflow runs it: cut, caption
 * plan, burned captions, then delivery to two platforms; every file must deliver with every check
 * passing. The speech is made here with ffmpeg (no voice model, no paid call): a buzzy voiced
 * tone in syllables of 0.5 s with a sharp plosive at each one and a pause every 3 s, and a
 * transcript written to match it. It fails on the two faults a real speech run met: a burned clip
 * one frame longer than its cut (the duration check), and a delivery whose AAC encode lifted the
 * true peak over the platform ceiling (+0.96 dBTP against -1 here, before the fix).
 */

let project: string;
let home: string;

beforeEach(() => {
  project = makeTempDir('mycs-speech-');
  home = makeTempDir('mycs-home-');
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({ project: () => project, home: () => home });

const SECONDS = 12;

// Voiced syllables (a square wave at 140 Hz under a 4 Hz envelope), a plosive burst at each
// syllable start, and silence from 2.4 s to 3 s of every 3 s.
const SPEECH_AUDIO =
  `aevalsrc='(0.12*sgn(sin(2*PI*140*t))*pow(abs(sin(2*PI*2*t)),2)` +
  `+if(lt(mod(t,0.5),0.04),0.8*sgn(sin(2*PI*300*t)),0))*lt(mod(t,3),2.4)':s=48000:d=${SECONDS}`;

const SENTENCES = [
  'Small forces add up.',
  'Wind pushes a little.',
  'Water wears the stone.',
  'That is the lesson.',
];

/**
 * The transcript of `SPEECH_AUDIO`: one sentence per stretch of speech, one word per syllable
 * (0.5 s apart, each 0.4 s long), from the first syllable of each 3 s.
 */
function transcript() {
  return {
    language: 'en',
    duration_s: SECONDS,
    segments: SENTENCES.map((sentence, index) => {
      const words = sentence.split(' ').map((word, at) => {
        const start = index * 3 + at * 0.5;
        return { start, end: start + 0.4, word: ` ${word}`, prob: 0.9 };
      });
      return { start: words[0]!.start, end: words.at(-1)!.end, text: sentence, words };
    }),
  };
}

/**
 * The number of video frames of a project file, counted by decoding it.
 */
function frames(path: string): number {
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

it(
  'delivers a captioned speech clip to reels and shorts with every check passing',
  // Up to 90 s on a slow Windows runner.
  { timeout: 180_000 },
  () => {
    cli.ok('init');
    cli.ok(
      'run',
      'start',
      '--title',
      'Speech clip',
      '--size',
      'quick',
      '--workflow',
      'clips',
      ...WITH_BUDGET,
    );
    const path = makeSource(
      project,
      'talk.mp4',
      SECONDS,
      [`testsrc2=duration=${SECONDS}:size=1080x1920:rate=30`],
      '[0:v]null[v]',
      SPEECH_AUDIO,
    );
    const source = cli.ok(
      'asset',
      'add',
      path,
      '--licence',
      'own',
      '--source',
      'made for the test',
    )['asset_id'] as string;
    writeFileSync(join(project, 'sources', 'talk.json'), JSON.stringify(transcript()));
    const text = cli.ok(
      ...[
        'asset',
        'add',
        'sources/talk.json',
        '--licence',
        'own',
        '--source',
        'written for the test',
      ],
    )['asset_id'] as string;

    // 10.1 s at 30 fps: 303 whole frames, from the first syllable to past the last word.
    const clip = cli.ok(
      ...['run', 'video.cut', '--source', source, '--in', '0', '--out', '10.1', '--slot', 'clip-1'],
    )['asset_id'] as string;
    const plan = cli.ok('run', 'captions.make', '--clip', clip, '--transcript', text);
    const burned = cli.ok(
      ...['run', 'captions.burn', '--clip', clip, '--plan', plan['asset_id'] as string],
      ...['--deliverable', 'clip-1'],
    );
    approveFinal(cli);
    const delivered = ['reels', 'shorts'].map((platform) =>
      cli.json(
        ...['run', 'deliver.platform', '--source', burned['asset_id'] as string],
        ...['--platform', platform, '--deliverable', 'clip-1'],
      ),
    );

    const failing = (contract: Record<string, unknown> | undefined) =>
      ((contract?.['checks'] ?? []) as { name: string; verdict: string }[]).filter(
        (check) => check.verdict !== 'pass',
      );
    expect([plan, burned].map(failing)).toEqual([[], []]);
    expect(delivered.map((result) => [result.status, failing(result.json)])).toEqual([
      [0, []],
      [0, []],
    ]);
    expect(delivered.map((result) => result.json?.['delivered'])).toEqual([
      'deliver/reels/clip-1.mp4',
      'deliver/shorts/clip-1.mp4',
    ]);
    expect([
      frames(`assets/video.edit/${clip}.mp4`),
      frames(burned['path'] as string),
      frames('deliver/reels/clip-1.mp4'),
      frames('deliver/shorts/clip-1.mp4'),
    ]).toEqual([303, 303, 303, 303]);
    // No check of the run failed or stayed unrun on the way.
    const verdicts = readEvents(project)
      .filter((event) => event.type === 'check')
      .map((event) => (event.data as { verdict: string }).verdict);
    expect(verdicts.filter((verdict) => verdict !== 'pass')).toEqual([]);
    expect(cli.json('end')).toMatchObject({ status: 0, json: { type: 'run.end' } });
  },
);
