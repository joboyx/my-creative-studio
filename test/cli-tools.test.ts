import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fold, readAssets, readEvents } from '../src/core/index.js';
import {
  FAKE_TOOL_BUNDLE,
  WITH_BUDGET,
  approveFinal,
  cliRunner,
  outputEvents,
} from './cli/bundle.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

let project: string;
let home: string;

beforeEach(() => {
  project = makeTempDir('mycs-tools-');
  home = makeTempDir('mycs-home-');
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

// The CLI users run, and the same CLI with the fake tool test.fake registered.
const cli = cliRunner({ project: () => project, home: () => home });
const fake = cliRunner({ project: () => project, home: () => home, bundle: FAKE_TOOL_BUNDLE });

const SOURCE_TEXT = 'A public-domain talk, as text.';

function startRun(size: 'quick' | 'standard' = 'quick'): void {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Talk clips', '--size', size, ...WITH_BUDGET);
}

/**
 * Writes a source file and brings it in with `mycs asset add`; returns its asset id.
 */
function addSource(name = 'talk.txt', ...args: string[]): string {
  // mycs init made sources/.
  writeFileSync(join(project, 'sources', name), SOURCE_TEXT);
  const added = cli.ok(
    'asset',
    'add',
    `sources/${name}`,
    '--licence',
    'public-domain',
    '--source',
    'https://example.org/talk',
    ...args,
  );
  return added['asset_id'] as string;
}

function sha256(text: string): string {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

describe('mycs run <tool> through the bundle', SLOW, () => {
  it('writes one asset record, one asset.add and one check per registry check, and prints the contract', () => {
    startRun();
    const source = addSource();
    const eventsBefore = readEvents(project).length;

    const contract = fake.ok(
      'run',
      'test.fake',
      '--source',
      source,
      '--label',
      'take-1',
      '--start-s',
      '2.5',
      '--slot',
      'clip-1',
    );

    const assetId = contract['asset_id'] as string;
    expect(contract).toEqual({
      asset_id: expect.stringMatching(/^as_/),
      path: `assets/test.fake/${assetId}.txt`,
      type: 'text',
      cost_usd: 0,
      parents: [source],
      checks: [
        { id: expect.stringMatching(/^ck_/), kind: 'measured', name: 'size', verdict: 'pass' },
        {
          id: expect.stringMatching(/^ck_/),
          kind: 'measured',
          name: 'spelling',
          verdict: 'not_run',
        },
      ],
    });
    const output = `take-1:${SOURCE_TEXT.length}`;
    expect(readFileSync(join(project, `assets/test.fake/${assetId}.txt`), 'utf8')).toBe(output);
    expect(readAssets(project).slice(1)).toEqual([
      {
        v: 1,
        id: assetId,
        path: `assets/test.fake/${assetId}.txt`,
        type: 'text',
        hash: sha256(output),
        parents: [source],
        made: {
          tool: 'test.fake',
          settings: { label: 'take-1', start_s: 2.5 },
          deterministic: true,
        },
        cost_usd: 0,
        rights: {
          source: 'https://example.org/talk',
          licence: 'public-domain',
          ai_made: false,
          people: [],
        },
      },
    ]);
    const written = readEvents(project).slice(eventsBefore);
    const work = expect.stringMatching(/^wk_/) as string;
    expect(written.map((event) => [event.by, event.type, event.data])).toEqual([
      [
        'studio',
        'work.start',
        {
          work,
          tool: 'test.fake',
          title: 'Writing the label',
          part: 'clip-1',
          owner: { pid: expect.any(Number) as number, host: expect.any(String) as string },
        },
      ],
      // The event log carries the file hash too, so a rewritten record does not match it.
      ['studio', 'asset.add', { asset: assetId, slot: 'clip-1', hash: sha256(output) }],
      [
        'studio',
        'check',
        {
          id: expect.stringMatching(/^ck_/),
          asset: assetId,
          kind: 'measured',
          name: 'size',
          metric: 'bytes',
          value: SOURCE_TEXT.length,
          verdict: 'pass',
        },
      ],
      [
        'studio',
        'check',
        {
          id: expect.stringMatching(/^ck_/),
          asset: assetId,
          kind: 'measured',
          name: 'spelling',
          verdict: 'not_run',
          evidence: 'test.fake did not report this check',
        },
      ],
      ['studio', 'work.end', { work, outcome: 'done', asset: assetId }],
    ]);
  });

  it('records only the failure when the tool fails', () => {
    startRun();
    const source = addSource();
    const eventsBefore = readEvents(project).length;

    const result = fake.json('run', 'test.fake', '--source', source, '--fail');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toEqual({
      error: 'the fake tool failed',
      hint: 'run it without --fail',
    });
    const written = readEvents(project).slice(eventsBefore);
    expect(written.map((event) => event.type)).toEqual(['work.start', 'work.end']);
    expect(written.at(-1)?.data).toMatchObject({
      outcome: 'failed',
      reason: 'the fake tool failed',
    });
    expect(readAssets(project)).toHaveLength(1);
    expect(existsSync(join(project, 'assets/test.fake'))).toBe(false);
  });

  it('records no output when the tool reports a check that is not valid', () => {
    startRun();
    const source = addSource();
    const eventsBefore = outputEvents(project).length;

    const result = fake.json('run', 'test.fake', '--source', source, '--bad-check');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: expect.stringContaining('invalid check "size" from tool test.fake'),
    });
    expect(outputEvents(project)).toHaveLength(eventsBefore);
    expect(readAssets(project)).toHaveLength(1);
    expect(existsSync(join(project, 'assets/test.fake'))).toBe(false);
  });

  it('refuses an empty --slot and writes no file, record or event', () => {
    startRun();
    const source = addSource();
    const eventsBefore = readEvents(project).length;

    const run = fake.json('run', 'test.fake', '--source', source, '--slot', '');
    const add = cli.json(
      'asset',
      'add',
      'sources/talk.txt',
      '--licence',
      'public-domain',
      '--source',
      'test',
      '--slot',
      '',
    );

    for (const result of [run, add]) {
      expect(result.status).toBe(1);
      expect(JSON.parse(result.stderr)).toMatchObject({
        error: expect.stringContaining("'--slot <slot>' argument '' is invalid"),
        hint: expect.stringContaining('--help'),
      });
    }
    expect(readEvents(project)).toHaveLength(eventsBefore);
    expect(readAssets(project)).toHaveLength(1);
    expect(readdirSync(join(project, 'assets'))).toEqual(['source']);
    expect(readdirSync(join(project, 'assets', 'source'))).toHaveLength(1);
  });

  it('fails with a hint for an input asset that is not in the project', () => {
    startRun();

    const result = fake.json('run', 'test.fake', '--source', 'as_missing');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: expect.stringContaining('no asset "as_missing"'),
      hint: 'use an asset_id that mycs asset add or mycs run <tool> printed',
    });
  });

  it('shows the typed inputs and the registry example in the tool help', () => {
    const { stdout } = fake.text('run', 'test.fake', '--help');

    expect(stdout).toContain('--source <asset_id>');
    expect(stdout).toContain('--start-s <number>');
    expect(stdout).toContain('--label <string>');
    expect(stdout).toContain('(default: "take")');
    expect(stdout).toContain('--slot <slot>');
    expect(stdout).toContain('Example:\n  $ mycs run test.fake --source as_');
  });

  it('keeps mycs run start next to the tools', () => {
    cli.ok('init');

    expect(fake.ok('run', 'start', '--title', 'Talk clips', '--size', 'quick')).toEqual({
      run: 'r1',
    });
  });
});

describe('mycs tools', SLOW, () => {
  it('lists the shipped tools in the bundle users run, and the fake tool only in the test bundle', () => {
    const shipped = cli.ok('tools', '--json')['tools'] as { id: string }[];
    const withFake = fake.ok('tools', '--json')['tools'] as { id: string }[];

    expect(shipped).toEqual([
      expect.objectContaining({ id: 'audio.beats', capability: 'audio.beats', output: 'text' }),
      expect.objectContaining({ id: 'audio.clean', capability: 'audio.clean', output: 'audio' }),
      expect.objectContaining({ id: 'audio.mix', capability: 'audio.mix', output: 'audio' }),
      expect.objectContaining({
        id: 'audio.separate',
        capability: 'audio.separate',
        output: 'audio',
      }),
      expect.objectContaining({ id: 'captions.burn', capability: 'video.captions' }),
      expect.objectContaining({ id: 'captions.make', capability: 'captions.plan' }),
      expect.objectContaining({ id: 'deliver.file', capability: 'deliver.file' }),
      expect.objectContaining({ id: 'deliver.platform', capability: 'deliver.platform' }),
      expect.objectContaining({ id: 'design.render', capability: 'image.design', output: 'image' }),
      expect.objectContaining({
        id: 'frames.contact',
        capability: 'frames.contact',
        output: 'image',
      }),
      expect.objectContaining({ id: 'image.crop', capability: 'image.crop', output: 'image' }),
      expect.objectContaining({ id: 'image.cutout', capability: 'image.cutout', output: 'image' }),
      expect.objectContaining({ id: 'image.format', capability: 'image.format', output: 'image' }),
      expect.objectContaining({
        id: 'image.upscale',
        capability: 'image.upscale',
        output: 'image',
      }),
      expect.objectContaining({
        id: 'motion.preview',
        capability: 'motion.preview',
        output: 'other',
      }),
      expect.objectContaining({
        id: 'motion.render',
        capability: 'motion.render',
        output: 'video',
      }),
      expect.objectContaining({ id: 'scene.detect', capability: 'scene.detect', output: 'text' }),
      expect.objectContaining({
        id: 'scene3d.build',
        capability: 'scene3d.build',
        output: 'model3d',
      }),
      expect.objectContaining({
        id: 'scene3d.render',
        capability: 'scene3d.render',
        output: 'video',
      }),
      expect.objectContaining({
        id: 'scene3d.still',
        capability: 'scene3d.render',
        output: 'image',
      }),
      expect.objectContaining({ id: 'source.get', capability: 'source.get', output: 'other' }),
      expect.objectContaining({ id: 'source.search', capability: 'source.search' }),
      expect.objectContaining({
        id: 'speech.transcribe',
        capability: 'speech.transcribe',
        output: 'text',
      }),
      expect.objectContaining({
        id: 'subtitles.make',
        capability: 'subtitles.make',
        output: 'text',
      }),
      expect.objectContaining({ id: 'video.assemble', capability: 'video.assemble' }),
      expect.objectContaining({ id: 'video.cut', capability: 'video.edit', output: 'video' }),
      expect.objectContaining({ id: 'video.probe', capability: 'video.measure', output: 'text' }),
      expect.objectContaining({ id: 'video.reframe', capability: 'video.reframe' }),
      expect.objectContaining({ id: 'video.search', capability: 'video.search', output: 'text' }),
      expect.objectContaining({ id: 'video.zoom', capability: 'video.zoom', output: 'video' }),
    ]);
    expect(withFake).toEqual([
      ...shipped,
      expect.objectContaining({ id: 'test.fake', capability: 'test.fake', output: 'text' }),
      expect.objectContaining({ id: 'test.slow', capability: 'speech.transcribe' }),
    ]);
    expect(
      cli
        .text('tools')
        .stdout.split('\n')
        .map((line) => line.split('  ')[0]),
    ).toEqual([
      'audio.beats',
      'audio.clean',
      'audio.mix',
      'audio.separate',
      'captions.burn',
      'captions.make',
      'deliver.file',
      'deliver.platform',
      'design.render',
      'frames.contact',
      'image.crop',
      'image.cutout',
      'image.format',
      'image.upscale',
      'motion.preview',
      'motion.render',
      'scene.detect',
      'scene3d.build',
      'scene3d.render',
      'scene3d.still',
      'source.get',
      'source.search',
      'speech.transcribe',
      'subtitles.make',
      'video.assemble',
      'video.cut',
      'video.probe',
      'video.reframe',
      'video.search',
      'video.zoom',
    ]);
    expect(fake.text('tools').stdout).toMatch(/^test\.fake {2}test\.fake {2}A fake tool/m);
  });

  it('names what each tool misses on this machine, from the same list as mycs doctor', () => {
    // A machine with ffmpeg and nothing else (test/fixtures/fake-tool/fake-machine.ts).
    const machine = { tools: { ffmpeg: 'ffmpeg version 7.1', ffprobe: 'ffprobe version 7.1' } };
    const bare = cliRunner({
      project: () => project,
      home: () => home,
      bundle: FAKE_TOOL_BUNDLE,
      env: () => ({ MYCS_TEST_MACHINE: JSON.stringify(machine), MYCS_REMOTION_DIR: home }),
    });

    const listed = bare.ok('tools', '--json')['tools'] as { id: string; missing: string[] }[];
    const missing = Object.fromEntries(listed.map((tool) => [tool.id, tool.missing]));

    expect(missing).toMatchObject({
      'video.cut': [],
      'deliver.platform': [],
      'speech.transcribe': ['uv'],
      'image.cutout': ['uv'],
      'scene3d.build': ['blender'],
      'motion.preview': ['remotion'],
      'test.fake': [],
    });
    expect(bare.text('tools').stdout).toMatch(
      /^speech\.transcribe {2}speech\.transcribe {2}.* \[missing on this machine: uv; see mycs doctor\]$/m,
    );
  });
});

describe('mycs asset', SLOW, () => {
  it('copies a source into assets/source/ with its rights and keeps the original', () => {
    startRun();
    writeFileSync(join(project, 'sources', 'film.mp4'), 'not really a film');

    const added = cli.ok(
      'asset',
      'add',
      'sources/film.mp4',
      '--licence',
      'public-domain',
      '--source',
      'An archive film',
    );

    const id = added['asset_id'] as string;
    expect(added).toEqual({
      asset_id: expect.stringMatching(/^as_/),
      path: `assets/source/${id}.mp4`,
      type: 'video',
      cost_usd: 0,
      parents: [],
      checks: [],
    });
    expect(readFileSync(join(project, `assets/source/${id}.mp4`), 'utf8')).toBe(
      'not really a film',
    );
    expect(readFileSync(join(project, 'sources', 'film.mp4'), 'utf8')).toBe('not really a film');
    expect(readAssets(project)).toEqual([
      expect.objectContaining({
        id,
        hash: sha256('not really a film'),
        made: { tool: 'asset.add', deterministic: false },
        rights: { source: 'An archive film', licence: 'public-domain', ai_made: false, people: [] },
      }),
    ]);
    expect(readEvents(project).at(-1)).toMatchObject({ type: 'asset.add', data: { asset: id } });
  });

  it('fails with a hint for a file that does not exist', () => {
    startRun();

    const result = cli.json('asset', 'add', 'nope.mp4', '--licence', 'x', '--source', 'y');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toEqual({
      error: `no file ${join(project, 'nope.mp4')}`,
      hint: 'pass the path of an existing file',
    });
  });

  it('picks and rejects takes, and refuses a pick for a slot the take is not in', () => {
    startRun();
    const first = addSource('a.txt', '--slot', 'clip-1');
    const second = addSource('b.txt', '--slot', 'clip-1');

    const picked = cli.ok('asset', 'status', first, 'pick', '--slot', 'clip-1');
    cli.ok('asset', 'status', second, 'reject');
    const wrongSlot = cli.json('asset', 'status', second, 'pick', '--slot', 'clip-2');

    expect(picked).toMatchObject({ type: 'asset.status', asset: first, status: 'picked' });
    const state = fold(readEvents(project), 'r1');
    expect([state.picked, state.rejected]).toEqual([[first], [second]]);
    expect(wrongSlot.status).toBe(1);
    expect(JSON.parse(wrongSlot.stderr)).toEqual({
      error: `asset "${second}" is not a take of slot "clip-2"`,
      hint: 'slot "clip-2" has no takes in run r1',
    });
  });
});

describe('mycs check record', SLOW, () => {
  it('records a check on an asset with its value and evidence', () => {
    startRun();
    const source = addSource();

    const recorded = cli.ok(
      'check',
      'record',
      '--asset',
      source,
      '--kind',
      'looked',
      '--name',
      'framing',
      '--verdict',
      'fail',
      '--value',
      '6.5',
      '--note',
      'The speaker is cut off at the top',
    );

    expect(recorded).toMatchObject({ type: 'check', verdict: 'fail' });
    expect(readEvents(project).at(-1)).toMatchObject({
      by: 'agent',
      data: {
        id: recorded['check'],
        asset: source,
        kind: 'looked',
        name: 'framing',
        verdict: 'fail',
        value: 6.5,
        evidence: 'The speaker is cut off at the top',
      },
    });
  });

  it('fails with a hint for an asset that is not in the project', () => {
    startRun();

    const result = cli.json(
      'check',
      'record',
      '--asset',
      'as_missing',
      '--kind',
      'looked',
      '--name',
      'framing',
      '--verdict',
      'pass',
    );

    expect(result.status).toBe(1);
    expect(readEvents(project).some((event) => event.type === 'check')).toBe(false);
  });

  /**
   * Records a check of the given verdict on an asset; returns the printed check id.
   */
  function recordCheck(asset: string, verdict: string, ...args: string[]): string {
    const recorded = cli.ok(
      'check',
      'record',
      '--asset',
      asset,
      '--kind',
      'measured',
      '--name',
      'loudness',
      '--verdict',
      verdict,
      ...args,
    );
    return recorded['check'] as string;
  }

  it('clears a failed check when it runs again and passes, so the run can end', () => {
    startRun();
    const source = addSource('talk.txt', '--slot', 'clip-1');
    const failed = recordCheck(source, 'fail');

    const refused = cli.json('end');
    const passed = recordCheck(source, 'pass');

    expect(refused).toMatchObject({
      status: 3,
      json: {
        code: 'delivery_blocked',
        message: expect.stringContaining(
          `loudness ${failed} (fail). To unblock: fix what a check found, run it again and record the new result under its id: mycs check record --id ${failed} --asset ${source} --kind measured --name loudness --verdict pass|fail|not_run`,
        ),
      },
    });
    expect(passed).toBe(failed);
    expect(cli.ok('status', '--json')['delivery_blockers']).toEqual([]);
    approveFinal(cli);
    expect(cli.ok('end')).toMatchObject({ type: 'run.end' });
  });

  it('records a new result under the id given with --id', () => {
    startRun();
    const source = addSource('talk.txt', '--slot', 'clip-1');
    const failed = recordCheck(source, 'fail');

    const renamed = cli.ok(
      'check',
      'record',
      '--id',
      failed,
      '--asset',
      source,
      '--kind',
      'measured',
      '--name',
      'loudness-lufs',
      '--verdict',
      'pass',
    );

    expect(renamed['check']).toBe(failed);
    approveFinal(cli);
    expect(cli.ok('end')).toMatchObject({ type: 'run.end' });
  });

  it('refuses an --id that is not a check of the run, or that is on another asset', () => {
    startRun();
    const first = addSource('a.txt', '--slot', 'clip-1');
    const second = addSource('b.txt');
    const failed = recordCheck(first, 'fail');
    cli.ok('asset', 'status', first, 'pick');
    const eventsBefore = readEvents(project).length;

    const unknown = cli.json(
      'check',
      'record',
      '--id',
      'ck_unknown',
      '--asset',
      first,
      '--kind',
      'measured',
      '--name',
      'loudness',
      '--verdict',
      'pass',
    );
    const otherAsset = cli.json(
      'check',
      'record',
      '--id',
      failed,
      '--asset',
      second,
      '--kind',
      'measured',
      '--name',
      'loudness',
      '--verdict',
      'pass',
    );

    expect([unknown.status, otherAsset.status]).toEqual([1, 1]);
    expect(JSON.parse(unknown.stderr)).toEqual({
      error: 'no check "ck_unknown" in run r1',
      hint: 'leave out --id to record a new check, or use a check id that mycs status or a refusal named',
    });
    expect(JSON.parse(otherAsset.stderr)).toEqual({
      error: `check "${failed}" is on asset ${first}, not ${second}`,
      hint: `record it with --asset ${first}, or leave out --id to record a new check on ${second}`,
    });
    expect(readEvents(project)).toHaveLength(eventsBefore);
    expect(cli.json('end')).toMatchObject({ status: 3, json: { code: 'delivery_blocked' } });
  });

  it('does not block delivery on the checks of a rejected asset', () => {
    startRun();
    const first = addSource('a.txt', '--slot', 'clip-1');
    recordCheck(first, 'fail');

    cli.ok('asset', 'status', first, 'reject');

    expect(cli.ok('status', '--json')['delivery_blockers']).toEqual([]);
    approveFinal(cli);
    expect(cli.ok('end')).toMatchObject({ type: 'run.end' });
  });

  it('shows the checks of a source but does not block delivery on them', () => {
    startRun();
    const source = addSource();
    recordCheck(source, 'fail');

    const status = cli.ok('status', '--json');

    expect(status).toMatchObject({
      delivery_blockers: [],
      counts: { checks: { pass: 0, fail: 1, not_run: 0 } },
    });
    approveFinal(cli);
    expect(cli.ok('end')).toMatchObject({ type: 'run.end' });
  });
});

describe('mycs version add', SLOW, () => {
  it('numbers the versions of a deliverable and copies each to renders/', () => {
    startRun();
    const first = addSource('a.txt');
    const second = addSource('b.txt');

    const v1 = cli.ok('version', 'add', 'clip-1', '--asset', first);
    const v2 = cli.ok('version', 'add', 'clip-1', '--asset', second);

    expect([v1, v2]).toMatchObject([
      { type: 'version.add', deliverable: 'clip-1', version: 1, path: 'renders/clip-1/v1.txt' },
      { type: 'version.add', deliverable: 'clip-1', version: 2, path: 'renders/clip-1/v2.txt' },
    ]);
    expect(readdirSync(join(project, 'renders', 'clip-1')).sort()).toEqual(['v1.txt', 'v2.txt']);
    expect(fold(readEvents(project), 'r1').versions['clip-1']?.map((v) => v.asset)).toEqual([
      first,
      second,
    ]);
  });

  it('refuses a deliverable name that is not a folder name', () => {
    startRun();
    const source = addSource();

    const result = cli.json('version', 'add', '../up', '--asset', source);

    expect(result.status).toBe(1);
    expect(existsSync(join(project, 'up'))).toBe(false);
  });
});

describe('the final gate of a standard run', SLOW, () => {
  it('opens only after a reviewed check exists; a review that did not run then blocks delivery', () => {
    startRun('standard');
    const source = addSource('talk.txt', '--slot', 'clip-1');

    const refused = cli.json('gate', 'open', 'final', '--title', 'Ship the clips?');
    cli.ok(
      'check',
      'record',
      '--asset',
      source,
      '--kind',
      'reviewed',
      '--name',
      'reviewer',
      '--verdict',
      'not_run',
    );
    const opened = cli.ok('gate', 'open', 'final', '--title', 'Ship the clips?');
    const status = cli.ok('status', '--json');

    expect(refused).toMatchObject({
      status: 3,
      json: {
        refused: true,
        code: 'review_missing',
        message: expect.stringContaining('mycs check record --asset <id> --kind reviewed'),
      },
    });
    expect(opened).toMatchObject({ type: 'gate.open', waiting: true });
    expect(status).toMatchObject({
      waiting: [{ gate: 'final', options: ['approve', 'notes', 'accept-not-run', 'reject'] }],
      delivery_blockers: [{ name: 'reviewer', verdict: 'not_run', asset: source }],
    });
  });

  it('refuses to end the run without a review, so skipping the final gate skips no review', () => {
    startRun('standard');
    const source = addSource();
    const take = addSource('take.txt', '--slot', 'clip-1');
    const review = (asset: string) =>
      cli.ok(
        'check',
        'record',
        '--asset',
        asset,
        '--kind',
        'reviewed',
        '--name',
        'reviewer',
        '--verdict',
        'pass',
      );

    const refused = cli.json('end');
    review(source);
    // A review of the source is not a review of what ships.
    const sourceOnly = cli.json('end');
    review(take);

    expect(sourceOnly).toMatchObject({ status: 3, json: { code: 'review_missing' } });
    expect(refused).toMatchObject({
      status: 3,
      json: {
        refused: true,
        code: 'review_missing',
        message: expect.stringContaining(
          'needs an independent review before the run can end. Record it, also when the review could not run: mycs check record --asset <id> --kind reviewed',
        ),
      },
    });
    approveFinal(cli);
    expect(cli.ok('end')).toMatchObject({ type: 'run.end' });
  });

  it('does not count the review of a rejected asset, so a re-cut take needs its own review', () => {
    startRun('standard');
    const first = addSource('a.txt', '--slot', 'clip-1');
    const second = addSource('b.txt', '--slot', 'clip-1');
    cli.ok(
      'check',
      'record',
      '--asset',
      first,
      '--kind',
      'reviewed',
      '--name',
      'reviewer',
      '--verdict',
      'fail',
    );
    cli.ok('asset', 'status', first, 'reject');
    cli.ok('asset', 'status', second, 'pick');

    const gate = cli.json('gate', 'open', 'final', '--title', 'Ship it?');
    const end = cli.json('end');

    for (const refused of [gate, end]) {
      expect(refused).toMatchObject({
        status: 3,
        json: {
          code: 'review_missing',
          message: expect.stringContaining(`mycs check record --asset ${second} --kind reviewed`),
        },
      });
    }
    expect(readEvents(project).at(-1)).toMatchObject({ type: 'asset.status' });
  });

  it('treats a picked asset with no slot as shipping: its checks block and its review counts', () => {
    startRun('standard');
    const picked = addSource();
    cli.ok('asset', 'status', picked, 'pick');
    cli.ok(
      'check',
      'record',
      '--asset',
      picked,
      '--kind',
      'measured',
      '--name',
      'loudness',
      '--verdict',
      'fail',
    );

    const noReview = cli.json('end');
    cli.ok(
      'check',
      'record',
      '--asset',
      picked,
      '--kind',
      'reviewed',
      '--name',
      'reviewer',
      '--verdict',
      'pass',
    );
    const blocked = cli.json('end');

    expect(noReview).toMatchObject({
      status: 3,
      json: {
        code: 'review_missing',
        message: expect.stringContaining(`mycs check record --asset ${picked} --kind reviewed`),
      },
    });
    expect(blocked).toMatchObject({
      status: 3,
      json: { code: 'delivery_blocked', message: expect.stringContaining('loudness ck_') },
    });
  });

  it('needs no review on a quick run', () => {
    startRun('quick');

    expect(cli.ok('gate', 'open', 'final', '--title', 'Ship it?')).toMatchObject({
      type: 'gate.open',
    });
    cli.ok('gate', 'resolve', 'final', 'approve', '--by', 'user');
    expect(cli.ok('end')).toMatchObject({ type: 'run.end' });
  });
});
