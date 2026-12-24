import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readAssets, transcript } from '../src/core/index.js';
import { BUNDLE, FAKE_TOOL_BUNDLE, cliRunner, outputEvents } from './cli/bundle.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

let project: string;
let home: string;
let scratch: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  project = makeTempDir('mycs-speech-');
  home = makeTempDir('mycs-home-');
  scratch = makeTempDir('mycs-scratch-');
  env = {
    MYCS_FAKE_TRANSCRIPT: join(scratch, 'transcript.json'),
    MYCS_FAKE_TRANSCRIBE_REQUEST: join(scratch, 'request.json'),
  };
});

afterEach(() => {
  for (const dir of [project, home, scratch]) removeTempDir(dir);
});

// The CLI users run, and the same CLI whose speech.transcribe runs a fake runner (no uv, no model).
const cli = cliRunner({ project: () => project, home: () => home, env: () => env });
const fake = cliRunner({
  project: () => project,
  home: () => home,
  bundle: FAKE_TOOL_BUNDLE,
  env: () => env,
});

/**
 * Starts a quick run and brings in a source file with `mycs asset add`; returns its asset id.
 */
function addSource(name: string, content: string | Buffer = 'not really audio'): string {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Talk clips', '--size', 'quick');
  writeFileSync(join(project, 'sources', name), content);
  const added = cli.ok(
    'asset',
    'add',
    `sources/${name}`,
    '--licence',
    'public-domain',
    '--source',
    'https://example.org/talk',
  );
  return added['asset_id'] as string;
}

/**
 * Sets the transcript JSON that the fake runner returns.
 */
function helperReturns(value: unknown): void {
  writeFileSync(join(scratch, 'transcript.json'), JSON.stringify(value));
}

function word(text: string, start: number, end: number) {
  return { start, end, word: text, prob: 0.9 };
}

// 6 s of source; the segments cover 0–2.5 s and 3–5.8 s, so 5.3 s of 6 s (88%).
const TALK = {
  language: 'en',
  duration_s: 6,
  segments: [
    {
      start: 0,
      end: 2.5,
      text: 'Hello and welcome.',
      words: [word('Hello', 0, 0.6), word('and', 0.6, 1), word('welcome.', 1, 2.5)],
    },
    {
      start: 3,
      end: 5.8,
      text: 'Today we cut clips.',
      words: [
        word('Today', 3, 3.5),
        word('we', 3.5, 3.8),
        word('cut', 3.8, 4.3),
        word('clips.', 4.3, 5.8),
      ],
    },
  ],
};

describe('mycs run speech.transcribe', SLOW, () => {
  it('writes the transcript as a text asset made from the source, with a passing coverage check', () => {
    const source = addSource('talk.wav');
    helperReturns(TALK);
    const eventsBefore = outputEvents(project).length;

    const contract = fake.ok('run', 'speech.transcribe', '--source', source);

    const assetId = contract['asset_id'] as string;
    expect(contract).toEqual({
      asset_id: expect.stringMatching(/^as_/),
      path: `assets/speech.transcribe/${assetId}.json`,
      type: 'text',
      cost_usd: 0,
      parents: [source],
      checks: [
        {
          id: expect.stringMatching(/^ck_/),
          kind: 'measured',
          name: 'covers-source',
          verdict: 'pass',
        },
      ],
    });
    const written = JSON.parse(
      readFileSync(join(project, `assets/speech.transcribe/${assetId}.json`), 'utf8'),
    ) as unknown;
    expect(transcript.parse(written)).toEqual(TALK);
    expect(JSON.parse(readFileSync(join(scratch, 'request.json'), 'utf8'))).toEqual({
      media: join(project, `assets/source/${source}.wav`),
      out: expect.stringMatching(/transcript\.json$/),
      model: 'auto',
      device: 'cpu',
    });
    expect(readAssets(project).at(-1)).toMatchObject({
      id: assetId,
      parents: [source],
      made: {
        tool: 'speech.transcribe',
        settings: { model: 'small', device: 'cpu', backend: 'fake-cpu' },
        deterministic: false,
      },
      rights: { source: 'https://example.org/talk', licence: 'public-domain' },
    });
    expect(
      outputEvents(project)
        .slice(eventsBefore)
        .map((e) => [e.by, e.type, e.data]),
    ).toEqual([
      [
        'studio',
        'asset.add',
        { asset: assetId, hash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) },
      ],
      [
        'studio',
        'check',
        {
          id: expect.stringMatching(/^ck_/),
          asset: assetId,
          kind: 'measured',
          name: 'covers-source',
          metric: 'speech_coverage',
          value: 0.88,
          verdict: 'pass',
          evidence: 'last word ends at 5.8 s of 6 s; segments cover 88% of the source',
        },
      ],
    ]);
  });

  it('passes the model and the language to the speech-to-text helper and records them', () => {
    const source = addSource('talk.mp4');
    helperReturns(TALK);

    fake.ok('run', 'speech.transcribe', '--source', source, '--model', 'tiny', '--language', 'en');

    expect(JSON.parse(readFileSync(join(scratch, 'request.json'), 'utf8'))).toMatchObject({
      media: join(project, `assets/source/${source}.mp4`),
      model: 'tiny',
      language: 'en',
    });
    expect(readAssets(project).at(-1)?.made.settings).toEqual({
      model: 'tiny',
      language: 'en',
      device: 'cpu',
      backend: 'fake-cpu',
    });
  });

  it('runs on the Apple GPU when the machine has one, and records the backend and device', () => {
    const source = addSource('talk.wav');
    helperReturns(TALK);
    env = { ...env, MYCS_FAKE_DEVICES: 'mps,cpu' };

    fake.ok('run', 'speech.transcribe', '--source', source);

    expect(JSON.parse(readFileSync(join(scratch, 'request.json'), 'utf8'))).toMatchObject({
      model: 'auto',
      device: 'mps',
    });
    expect(readAssets(project).at(-1)?.made.settings).toEqual({
      model: 'small',
      device: 'mps',
      backend: 'fake-mps',
    });
  });

  it('records why it ran on the CPU when the GPU path cannot start', () => {
    const source = addSource('talk.wav');
    helperReturns(TALK);
    env = { ...env, MYCS_FAKE_DEVICES: 'cuda,cpu', MYCS_FAKE_UNAVAILABLE: 'cuda' };

    fake.ok('run', 'speech.transcribe', '--source', source);

    expect(readAssets(project).at(-1)?.made.settings).toEqual({
      model: 'small',
      device: 'cpu',
      backend: 'fake-cpu',
      device_note: 'no cuda driver',
    });
  });

  it('runs on the CPU with the reason when the asked GPU is not on the machine', () => {
    const source = addSource('talk.wav');
    helperReturns(TALK);

    fake.ok('run', 'speech.transcribe', '--source', source, '--device', 'mps');

    expect(JSON.parse(readFileSync(join(scratch, 'request.json'), 'utf8'))).toMatchObject({
      device: 'cpu',
    });
    expect(readAssets(project).at(-1)?.made.settings).toMatchObject({
      device: 'cpu',
      device_note: 'no mps device on this machine',
    });
  });

  it.each([
    { flag: '--device', value: 'gpu', error: 'speech.transcribe has no device "gpu"' },
    { flag: '--model', value: 'huge', error: 'speech.transcribe has no model "huge"' },
  ])('refuses $flag $value and records nothing', ({ flag, value, error }) => {
    const source = addSource('talk.wav');
    helperReturns(TALK);
    const eventsBefore = outputEvents(project).length;

    const result = fake.json('run', 'speech.transcribe', '--source', source, flag, value);

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({ error });
    expect(outputEvents(project)).toHaveLength(eventsBefore);
  });

  it.each([
    {
      case: 'a word that ends after the source',
      segments: [{ ...TALK.segments[0], end: 6.5, words: [word('late', 0, 6.5)] }],
      value: 1,
      evidence: 'last word ends at 6.5 s of 6 s; segments cover 100% of the source',
    },
    { case: 'no words', segments: [], value: 0, evidence: 'no words in 6 s of source' },
  ])('fails the coverage check for $case', ({ segments, value, evidence }) => {
    const source = addSource('talk.wav');
    helperReturns({ ...TALK, segments });

    const contract = fake.ok('run', 'speech.transcribe', '--source', source);

    expect(contract['checks']).toEqual([expect.objectContaining({ verdict: 'fail' })]);
    expect(outputEvents(project).at(-1)?.data).toMatchObject({
      name: 'covers-source',
      value,
      verdict: 'fail',
      evidence,
    });
  });

  it('passes the coverage check of a clip with little speech and says so in the evidence', () => {
    const source = addSource('gameplay.wav');
    // A gameplay clip: one shout near the end of 6 s, so the words cover 17% of the source.
    helperReturns({
      ...TALK,
      segments: [{ start: 4.8, end: 5.8, text: 'Go!', words: [word('Go!', 4.8, 5.8)] }],
    });

    const contract = fake.ok('run', 'speech.transcribe', '--source', source);

    expect(contract['checks']).toEqual([expect.objectContaining({ verdict: 'pass' })]);
    expect(outputEvents(project).at(-1)?.data).toEqual({
      id: expect.stringMatching(/^ck_/),
      asset: contract['asset_id'],
      kind: 'measured',
      name: 'covers-source',
      metric: 'speech_coverage',
      value: 0.17,
      verdict: 'pass',
      evidence:
        'last word ends at 5.8 s of 6 s; segments cover 17% of the source; little speech, so little to cut or caption',
    });
  });

  it('refuses a source that is not video or audio and records nothing', () => {
    const source = addSource('talk.txt');
    helperReturns(TALK);
    const eventsBefore = outputEvents(project).length;

    const result = fake.json('run', 'speech.transcribe', '--source', source);

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toEqual({
      error: `speech.transcribe needs a video or audio asset; ${source} is text`,
      hint: 'pass the asset_id of a video or audio file',
    });
    expect(outputEvents(project)).toHaveLength(eventsBefore);
    expect(existsSync(join(project, 'assets/speech.transcribe'))).toBe(false);
  });

  it('records nothing when the helper writes a transcript that does not match the schema', () => {
    const source = addSource('talk.wav');
    helperReturns({
      ...TALK,
      segments: [{ ...TALK.segments[0], words: [{ ...word('Hi', 0, 1), prob: 2 }] }],
    });
    const eventsBefore = outputEvents(project).length;

    const result = fake.json('run', 'speech.transcribe', '--source', source);

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: expect.stringContaining('invalid transcript from the speech-to-text helper'),
    });
    expect(outputEvents(project)).toHaveLength(eventsBefore);
    expect(existsSync(join(project, 'assets/speech.transcribe'))).toBe(false);
  });

  it('fails with the install hint when uv is not on PATH, in the bundle users run', () => {
    const source = addSource('talk.wav');
    const eventsBefore = outputEvents(project).length;
    // An empty folder as PATH: the CLI itself runs from the absolute Node path.
    env = { PATH: scratch, Path: scratch };

    const result = cli.json('run', 'speech.transcribe', '--source', source);

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toEqual({
      error: 'uv is not installed: speech.transcribe runs Whisper through uv',
      hint: expect.stringContaining('mycs doctor'),
    });
    expect(outputEvents(project)).toHaveLength(eventsBefore);
  });

  /*
   * A fake uv on PATH, in the bundle users run: like uv, it starts a child of its own (a sleep in
   * place of Python), writes both process ids and waits.
   */
  it.skipIf(process.platform === 'win32').each([
    { signal: 'SIGTERM', code: 143 },
    { signal: 'SIGINT', code: 130 },
  ] as const)(
    'stops the helper and its child when mycs gets $signal, and records nothing',
    async ({ signal, code }) => {
      const source = addSource('talk.wav');
      const eventsBefore = outputEvents(project).length;
      const bin = join(scratch, 'bin');
      const pids = join(scratch, 'pids');
      mkdirSync(bin);
      // The ids go to the file in one rename: the test must never read the file empty.
      writeFileSync(
        join(bin, 'uv'),
        `#!/bin/sh\nsleep 300 &\necho "$$ $!" > "${pids}.part"\nmv "${pids}.part" "${pids}"\nwait\n`,
        { mode: 0o755 },
      );
      env = { PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}` };

      const mycs = spawn(
        process.execPath,
        [BUNDLE, 'run', 'speech.transcribe', '--source', source],
        {
          cwd: project,
          env: { ...process.env, ...env, MY_CREATIVE_STUDIO_HOME: home },
          stdio: 'ignore',
        },
      );
      const exited = new Promise<number | null>((done) =>
        mycs.on('exit', (status) => done(status)),
      );
      const helper = await until(() =>
        existsSync(pids) ? readFileSync(pids, 'utf8').trim().split(' ').map(Number) : undefined,
      );
      mycs.kill(signal);

      expect(await exited).toBe(code);
      expect(await until(() => (helper.every((pid) => !alive(pid)) ? 'gone' : undefined))).toBe(
        'gone',
      );
      expect(outputEvents(project)).toHaveLength(eventsBefore);
    },
  );
});

/**
 * Whether a process with this id runs.
 */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Calls `read` every 50 ms until it returns a value, for at most 10 s.
 */
async function until<T>(read: () => T | undefined): Promise<T> {
  for (let tries = 0; tries < 200; tries++) {
    const value = read();
    if (value !== undefined) return value;
    await new Promise((wait) => setTimeout(wait, 50));
  }
  throw new Error('timed out after 10 s');
}

const has = (command: string, ...args: string[]) =>
  spawnSync(command, args, { stdio: 'ignore' }).status === 0;
// The real helper needs uv; the clip is spoken by macOS `say` (`-v ?` lists its voices).
const slow = process.env['MYCS_SLOW'] === '1' && has('uv', '--version') && has('say', '-v', '?');

describe.skipIf(!slow)(
  'mycs run speech.transcribe with faster-whisper (MYCS_SLOW=1, macOS say)',
  SLOW,
  () => {
    it('transcribes a spoken clip with word times inside the source', () => {
      cli.ok('init');
      cli.ok('run', 'start', '--title', 'Speech', '--size', 'quick');
      const spoken = 'The quick brown fox jumps over the lazy dog. Then it runs into the forest.';
      spawnSync('say', ['-o', join(project, 'sources', 'speech.aiff'), spoken]);
      const source = cli.ok(
        'asset',
        'add',
        'sources/speech.aiff',
        '--type',
        'audio',
        '--licence',
        'public-domain',
        '--source',
        'made with say',
      )['asset_id'] as string;

      const result = cli.json('run', 'speech.transcribe', '--source', source, '--language', 'en');

      expect(result.status, result.stderr).toBe(0);
      expect(result.json?.['checks']).toEqual([
        expect.objectContaining({ name: 'covers-source', verdict: 'pass' }),
      ]);
      const text = transcript.parse(
        JSON.parse(readFileSync(join(project, String(result.json?.['path'])), 'utf8')),
      );
      const words = text.segments.flatMap((segment) => segment.words);
      expect(words.map((w) => w.word.replace(/[^a-z]/gi, '').toLowerCase())).toEqual(
        expect.arrayContaining(['quick', 'brown', 'fox', 'forest']),
      );
      for (const w of words) expect(w.end).toBeLessThanOrEqual(text.duration_s + 0.1);
    }, 600_000);

    /*
     * The same clip and model on MLX Whisper and on faster-whisper: the same transcript shape,
     * the same words, and word times within 0.3 s, so captions and moments do not change with the
     * device.
     */
    it.runIf(process.platform === 'darwin' && process.arch === 'arm64')(
      'gives the same words and word times on the Apple GPU as on the CPU',
      () => {
        cli.ok('init');
        cli.ok('run', 'start', '--title', 'Speech', '--size', 'quick');
        const spoken = 'The quick brown fox jumps over the lazy dog. Then it runs into the forest.';
        spawnSync('say', ['-o', join(project, 'sources', 'speech.aiff'), spoken]);
        const source = cli.ok(
          'asset',
          'add',
          'sources/speech.aiff',
          '--type',
          'audio',
          '--licence',
          'public-domain',
          '--source',
          'made with say',
        )['asset_id'] as string;
        const run = (device: string) => {
          // The helper writes its progress to stderr, so only the exit code is checked.
          const made = cli.json(
            'run',
            'speech.transcribe',
            '--source',
            source,
            '--language',
            'en',
            '--model',
            'small',
            '--device',
            device,
          );
          expect(made.status, made.stderr).toBe(0);
          const text = transcript.parse(
            JSON.parse(readFileSync(join(project, String(made.json?.['path'])), 'utf8')),
          );
          return { text, settings: readAssets(project).at(-1)?.made.settings };
        };

        const gpu = run('mps');
        const cpu = run('cpu');

        expect(gpu.settings).toMatchObject({ backend: 'mlx-whisper', device: 'mps' });
        expect(cpu.settings).toMatchObject({ backend: 'faster-whisper', device: 'cpu' });
        const words = (text: typeof gpu.text) => text.segments.flatMap((segment) => segment.words);
        const plain = (text: typeof gpu.text) =>
          words(text).map((w) => w.word.replace(/[^a-z]/gi, '').toLowerCase());
        expect(plain(gpu.text)).toEqual(plain(cpu.text));
        words(gpu.text).forEach((w, index) => {
          expect(Math.abs(w.start - (words(cpu.text)[index]?.start ?? -1))).toBeLessThan(0.3);
        });
        expect(gpu.text.duration_s).toBeCloseTo(cpu.text.duration_s, 2);
      },
      900_000,
    );
  },
);
