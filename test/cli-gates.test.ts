import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type KnownEvent, appendEvent, fold, readAssets, readEvents } from '../src/core/index.js';
import { listeningTo } from '../src/core/listeners.js';
import { FAKE_TOOL_BUNDLE, cliRunner, outputEvents } from './cli/bundle.js';
import { talk } from './cli/media.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * A gate that waits for the user holds the run: the agent cannot move past it, deliver, or end
 * the run until the user answers. Driven through the test bundle (the real CLI plus the fake tool
 * test.fake, which makes a take with --slot).
 */

let project: string;
let home: string;

beforeEach(() => {
  project = makeTempDir('mycs-gates-');
  home = makeTempDir('mycs-home-');
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const cli = cliRunner({ project: () => project, home: () => home, bundle: FAKE_TOOL_BUNDLE });

const PLAN_TITLE = 'Cut these 2 clips?';

/**
 * Starts a run with the preset and the budget the user picked, brings in a text source and
 * returns its id. With a budget, Checkpoints asks; at $0 the run is free.
 */
function startRun(size: 'quick' | 'standard', gates = 'checkpoints', budget = '5'): string {
  cli.ok('init');
  cli.ok(
    'run',
    'start',
    ...['--title', 'Talk clips', '--size', size],
    ...['--budget', budget, '--gates', gates, '--by', 'user'],
  );
  writeFileSync(join(project, 'sources', 'talk.txt'), 'A public-domain talk, as text.');
  return cli.ok('asset', 'add', 'sources/talk.txt', '--licence', 'own', '--source', 'test')[
    'asset_id'
  ] as string;
}

/**
 * Starts a standard Checkpoints run at W2 with the storyboard gate open: before a promise is
 * locked a run with a budget counts as paid, so the gate asks the user. Returns the source id.
 */
function waitAtStoryboard(): string {
  const source = startRun('standard');
  cli.ok('stage', 'W2');
  writeFileSync(join(project, 'work', 'plan.json'), JSON.stringify(plan('Why it fell')));
  cli.ok('doc', 'put', 'storyboard', 'plan', '--file', 'work/plan.json');
  expect(cli.ok('gate', 'open', 'storyboard', '--title', PLAN_TITLE)).toMatchObject({
    waiting: true,
  });
  return source;
}

function plan(title: string) {
  return { rows: [{ id: 'clip-1', title, in_s: 1, out_s: 7, hook: 'A claim', why: 'Standalone' }] };
}

function review(asset: string): void {
  cli.ok(
    ...['check', 'record', '--asset', asset, '--kind', 'reviewed', '--name', 'reviewer'],
    ...['--verdict', 'pass'],
  );
}

const UNBLOCK = `To unblock: ask the user, then relay their answer: mycs gate resolve storyboard <answer> --by user (answers: approve, notes, reject); or, when the user answers on the page, wait for it: mycs wait.`;

describe('a gate that waits for the user', SLOW, () => {
  it('refuses every step past it with gate_open, names the gate and the unblock step, and writes nothing', () => {
    const source = waitAtStoryboard();
    const before = readEvents(project).length;
    const assetsBefore = readAssets(project).length;

    const steps: [string, string[]][] = [
      ['enter W3', ['stage', 'W3']],
      ['make a take for clip-1', ['run', 'test.fake', '--source', source, '--slot', 'clip-1']],
      [
        'make a take for clip-1',
        [
          ...['asset', 'add', 'sources/talk.txt', '--licence', 'own', '--source', 'test'],
          ...['--slot', 'clip-1'],
        ],
      ],
      ['run test.fake', ['run', 'test.fake', '--source', source]],
      ['record a version of clip-1', ['version', 'add', 'clip-1', '--asset', source]],
      [
        'run deliver.platform',
        [
          ...['run', 'deliver.platform', '--source', source, '--platform', 'reels'],
          ...['--deliverable', 'clip-1'],
        ],
      ],
      ['open or pass the version gate', ['gate', 'open', 'version', '--title', 'All cut?']],
      ['end', ['end']],
    ];
    const results = steps.map(([, args]) => cli.json(...args));
    // The end is held for the user too: an ended run never keeps a gate waiting.
    const userEnd = cli.json('end', '--by', 'user');

    for (const [index, [step]] of steps.entries()) {
      expect(results[index], step).toMatchObject({
        status: 3,
        json: {
          refused: true,
          code: 'gate_open',
          message: expect.stringContaining(
            `The storyboard gate waits for the user ("${PLAN_TITLE}"), so the run cannot ${step} yet. ${UNBLOCK}`,
          ),
        },
      });
    }
    expect(userEnd).toMatchObject({ status: 3, json: { code: 'gate_open' } });
    expect(readEvents(project)).toHaveLength(before);
    // A refused step leaves no file or record: no version, no take, no delivery.
    expect(readAssets(project)).toHaveLength(assetsBefore);
    expect(readdirSync(join(project, 'assets'))).toEqual(['source']);
    expect(readdirSync(join(project, 'assets', 'source'))).toHaveLength(1);
    expect(existsSync(join(project, 'renders', 'clip-1'))).toBe(false);
    expect(readdirSync(join(project, 'deliver'))).toEqual([]);
    expect(cli.ok('status', '--json')).toMatchObject({
      stage: 'W2',
      ended: false,
      waiting: [{ gate: 'storyboard', title: PLAN_TITLE }],
    });
  });

  it(
    'still allows reads, feed lines, block revisions, checks, sources, the same gate and the tools that only inform',
    SLOW,
    () => {
      const source = waitAtStoryboard();
      const video = cli.ok('asset', 'add', talk(project), '--licence', 'own', '--source', 'lavfi')[
        'asset_id'
      ] as string;
      writeFileSync(
        join(project, 'work', 'plan.json'),
        JSON.stringify(plan('Why the bridge fell')),
      );

      cli.ok('say', 'The plan has a new title', '--why', 'The user asked for it');
      cli.ok('doc', 'put', 'storyboard', 'plan', '--file', 'work/plan.json');
      cli.ok(
        ...['check', 'record', '--asset', source, '--kind', 'looked', '--name', 'framing'],
        ...['--verdict', 'pass'],
      );
      const reopened = cli.ok('gate', 'open', 'storyboard', '--title', 'Cut these 2 clips now?');
      const contact = cli.ok('run', 'frames.contact', '--source', video, '--count', '2');
      const probe = cli.ok('run', 'video.probe', '--source', video);
      const waited = cli.json('wait', '--timeout', '1');
      const status = cli.ok('status', '--json');

      expect(reopened).toMatchObject({ type: 'gate.open', waiting: true, gate: 'storyboard' });
      expect(contact).toMatchObject({ type: 'image', parents: [video] });
      expect(probe).toMatchObject({ type: 'text', parents: [video] });
      expect(waited).toMatchObject({
        status: 0,
        json: { status: 'waiting', gate: 'storyboard', title: 'Cut these 2 clips now?' },
      });
      expect(status).toMatchObject({ stage: 'W2', waiting: [{ gate: 'storyboard' }] });
      // A tool that only informs still cannot make a take while the gate waits.
      expect(
        cli.json('run', 'frames.contact', '--source', video, '--slot', 'clip-1'),
      ).toMatchObject({ status: 3, json: { code: 'gate_open' } });
    },
  );

  it('lets the run go on once the user answers', () => {
    const source = waitAtStoryboard();

    cli.ok('gate', 'resolve', 'storyboard', 'approve', '--by', 'user');

    expect(cli.ok('stage', 'W3')).toMatchObject({ stage: 'W3' });
    expect(cli.ok('run', 'test.fake', '--source', source, '--slot', 'clip-1')).toMatchObject({
      type: 'text',
    });
  });

  it('does not hold the run once the user sets that gate to auto', () => {
    const source = waitAtStoryboard();

    cli.ok('gates', 'set', '--gate', 'storyboard', '--mode', 'auto', '--by', 'user');

    expect(cli.ok('stage', 'W3')).toMatchObject({ stage: 'W3' });
    expect(cli.ok('run', 'test.fake', '--source', source, '--slot', 'clip-1')).toMatchObject({
      type: 'text',
    });
  });

  it('never waits at a gate in auto mode (Autopilot)', () => {
    const source = startRun('quick', 'autopilot');
    cli.ok('stage', 'W2');

    expect(cli.ok('gate', 'open', 'storyboard', '--title', PLAN_TITLE)).toMatchObject({
      waiting: false,
      mode: 'auto',
    });
    cli.ok('show', '--text', 'One clip');
    cli.ok('stage', 'W3');
    cli.ok('run', 'test.fake', '--source', source);
    // The final gate is auto too, so the run ends with no answer from the user.
    expect(cli.ok('end')).toMatchObject({ type: 'run.end' });
  });

  it('holds a tool whose id is not listed as informing, even on an informing capability', () => {
    const source = waitAtStoryboard();

    // test.slow has the capability speech.transcribe, but only the listed tool ids inform.
    expect(cli.json('run', 'test.slow', '--source', source)).toMatchObject({
      status: 3,
      json: { code: 'gate_open', message: expect.stringContaining('cannot run test.slow yet') },
    });
  });

  it('refuses a tool whose gate opened while it ran, and writes nothing it made', async () => {
    const source = startRun('quick');
    cli.ok('stage', 'W2');
    const events = readEvents(project).length;
    const records = readAssets(project).length;

    const running = cli.start(
      ...['run', 'test.slow', '--source', source],
      ...['--release', 'work/go', '--deliverable', 'clip-1'],
    );
    await until(() => existsSync(join(project, 'work', 'go.started')));
    // The tool passed the first check; the agent opens a gate before it ends.
    cli.ok('gate', 'open', 'storyboard', '--title', PLAN_TITLE);
    writeFileSync(join(project, 'work', 'go'), '');
    const result = await running;

    expect(result).toMatchObject({
      status: 3,
      json: { code: 'gate_open', message: expect.stringContaining('cannot run test.slow yet') },
    });
    expect(readdirSync(join(project, 'deliver'))).toEqual([]);
    expect(readAssets(project)).toHaveLength(records);
    expect(readdirSync(join(project, 'assets'))).toEqual(['source']);
    expect(
      readEvents(project)
        .slice(events)
        .map((event) => event.type),
    ).toEqual(['work.start', 'gate.open', 'work.end']);
    // Nothing went wrong with the work: the gate holds what it made.
    expect(readEvents(project).at(-1)?.data).toMatchObject({ outcome: 'dropped' });
  });
});

describe("the user's pause on a free run ($0)", SLOW, () => {
  /*
   * A free quick run at W2 with a picture of its own, which the user paused. Returns the ids of a
   * video source and of the text source.
   */
  function pausedRun(): { video: string; text: string } {
    const text = startRun('quick', 'checkpoints', '0');
    const video = String(
      cli.ok('asset', 'add', talk(project), '--licence', 'own', '--source', 'lavfi')['asset_id'],
    );
    cli.ok('stage', 'W2');
    cli.ok('show', '--text', 'One clip');
    cli.ok('pause', '--by', 'user', '--reason', 'Wait for the logo');
    return { video, text };
  }

  it('refuses every step that makes something with run_paused, names the way on, and writes nothing', () => {
    const { video, text } = pausedRun();
    const before = readEvents(project).length;
    const records = readAssets(project).length;

    const steps: [string, string[]][] = [
      ['enter W3', ['stage', 'W3']],
      ['run video.cut', ['run', 'video.cut', '--source', video, '--in', '0', '--out', '1']],
      ['make a take for clip-1', ['run', 'frames.contact', '--source', video, '--slot', 'clip-1']],
      [
        'make a take for clip-1',
        [
          ...['asset', 'add', 'sources/talk.txt', '--licence', 'own', '--source', 'test'],
          ...['--slot', 'clip-1'],
        ],
      ],
      ['make a take for clip-1', ['asset', 'slot', text, 'clip-1']],
      ['record a version of clip-1', ['version', 'add', 'clip-1', '--asset', text]],
      [
        'run deliver.file',
        [
          ...['run', 'deliver.file', '--source', text, '--kind', 'subtitles'],
          ...['--deliverable', 'clip-1'],
        ],
      ],
      ['open or pass the version gate', ['gate', 'open', 'version', '--title', 'All cut?']],
      ['start new work', ['work', 'start', 'Writing the hooks']],
      ['end', ['end']],
    ];
    for (const [step, args] of steps) {
      expect(cli.json(...args), args.join(' ')).toMatchObject({
        status: 3,
        json: {
          refused: true,
          code: 'run_paused',
          message: expect.stringContaining(
            `The user paused the run r1, so it cannot ${step} until the user resumes it. To unblock: wait for the user: mycs wait --run r1 `,
          ),
        },
      });
    }

    expect(readEvents(project)).toHaveLength(before);
    expect(readAssets(project)).toHaveLength(records);
    expect(existsSync(join(project, 'renders', 'clip-1'))).toBe(false);
    expect(readdirSync(join(project, 'deliver'))).toEqual([]);
  });

  it('still allows notes, documents, shown results, the end of open work and the tools that inform', () => {
    const text = startRun('quick', 'checkpoints', '0');
    const video = String(
      cli.ok('asset', 'add', talk(project), '--licence', 'own', '--source', 'lavfi')['asset_id'],
    );
    const work = String(cli.ok('work', 'start', 'Writing the hooks')['work']);
    cli.ok('pause', '--by', 'user');
    writeFileSync(join(project, 'work', 'plan.json'), JSON.stringify(plan('Why it fell')));

    const note = String(cli.ok('note', 'add', 'Louder', '--asset', text, '--by', 'user')['note']);
    cli.ok('note', 'reply', note, 'It will be.');
    cli.ok('doc', 'put', 'storyboard', 'plan', '--file', 'work/plan.json');
    cli.ok('show', '--text', 'A hook');
    cli.ok('say', 'Waiting for you');
    cli.ok('work', 'end', work);
    cli.ok('run', 'video.probe', '--source', video);
    expect(cli.ok('status', '--json')).toMatchObject({ paused: true });
    expect(cli.ok('wait', '--timeout', '1')).toMatchObject({ status: 'paused' });
  });

  it('is lifted by the resume of the user, which also ends the wait', async () => {
    const { text } = pausedRun();
    const wait = cli.start('wait', '--timeout', '20');
    await until(() => listeningTo(project, 'r1').listening);

    expect(cli.json('resume')).toMatchObject({ status: 3, json: { code: 'needs_user' } });
    cli.ok('resume', '--by', 'user');

    expect(await wait).toMatchObject({ status: 0, json: { status: 'idle', run: 'r1' } });
    cli.ok('stage', 'W3');
    cli.ok('version', 'add', 'clip-1', '--asset', text);
    expect(cli.ok('end')).toMatchObject({ type: 'run.end' });
  });

  it('does not hold the user, who may end the paused run', () => {
    pausedRun();

    expect(cli.ok('end', '--by', 'user')).toMatchObject({ type: 'run.end' });
  });

  it('keeps what a tool made when the pause came while it ran, for its slot after the resume', async () => {
    const source = startRun('quick', 'checkpoints', '0');
    const running = cli.start(
      ...['run', 'test.slow', '--source', source, '--slot', 'clip-1', '--release', 'work/go'],
    );
    await until(() => existsSync(join(project, 'work', 'go.started')));
    cli.ok('pause', '--by', 'user');
    writeFileSync(join(project, 'work', 'go'), '');
    const result = await running;

    const kept = readAssets(project).at(-1);
    const step = `mycs asset slot ${kept?.id} clip-1 --run r1`;
    expect(kept).toMatchObject({ parents: [source] });
    expect(existsSync(join(project, kept!.path))).toBe(true);
    expect(result).toMatchObject({
      status: 3,
      json: {
        code: 'run_paused',
        message: expect.stringContaining(
          `The output of this tool is kept: ${kept?.id} at ${kept?.path}, recorded with no slot; once the user resumes the run, put it in its slot: ${step}.`,
        ),
      },
    });
    expect(fold(readEvents(project)).slots).toEqual({});
    expect(readEvents(project).at(-1)?.data).toMatchObject({ outcome: 'dropped', asset: kept?.id });

    cli.ok('resume', '--by', 'user');
    cli.ok('asset', 'slot', kept!.id, 'clip-1');
    expect(fold(readEvents(project)).slots).toEqual({ 'clip-1': [kept?.id] });
  });
});

/**
 * Resolves once `done` is true; fails after 10 s.
 */
async function until(done: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!done()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe('the final gate before delivery and the end', SLOW, () => {
  it('refuses the end and delivery with final_missing until the user passes the final gate', () => {
    const source = startRun('quick');

    const end = cli.json('end');
    const deliver = cli.json(
      ...['run', 'deliver.platform', '--source', source, '--platform', 'reels'],
      ...['--deliverable', 'clip-1'],
    );
    cli.ok('gate', 'open', 'final', '--title', 'Deliver clip-1?');
    cli.ok('gate', 'resolve', 'final', 'notes', '--by', 'user', '--note', 'Shorter, please');
    const afterNotes = cli.json('end');

    expect(end).toMatchObject({
      status: 3,
      json: {
        code: 'final_missing',
        message:
          'The final gate asks the user, and the user has not answered it, so the run cannot end. To unblock: open the final gate (mycs gate open final --title <question>), wait for the user (mycs wait, or relay their answer: mycs gate resolve final approve --by user), then end the run again (mycs end).',
      },
    });
    expect(deliver).toMatchObject({
      status: 3,
      json: {
        code: 'final_missing',
        message: expect.stringContaining(
          'so no file can be delivered. To unblock: open the final gate (mycs gate open final',
        ),
      },
    });
    expect(afterNotes).toMatchObject({
      status: 3,
      json: {
        code: 'final_missing',
        message: expect.stringContaining('The user answered notes at the final gate'),
      },
    });
  });

  it('ends a standard run with exit 0 when the user answered every gate that asked', () => {
    const source = waitAtStoryboard();
    cli.ok('gate', 'resolve', 'storyboard', 'approve', '--by', 'user');
    cli.ok('stage', 'W3');
    const take = cli.ok('run', 'test.fake', '--source', source, '--slot', 'clip-1')[
      'asset_id'
    ] as string;
    cli.ok('asset', 'status', take, 'pick', '--slot', 'clip-1');
    cli.ok('stage', 'W5');
    review(take);
    // test.fake does not report its spelling check, so the final gate offers accept-not-run.
    cli.ok('gate', 'open', 'final', '--title', 'Deliver clip-1?');
    cli.ok('gate', 'resolve', 'final', 'accept-not-run', '--by', 'user');

    expect(cli.json('end')).toMatchObject({ status: 0, json: { type: 'run.end' } });
    expect(cli.ok('status', '--json')).toMatchObject({ ended: true, waiting: [] });
  });

  it('refuses delivery and the end with final_stale after a version the user never saw, until the user passes the final gate again', () => {
    const source = startRun('quick');
    const take = cli.ok('run', 'test.fake', '--source', source, '--slot', 'clip-1')[
      'asset_id'
    ] as string;
    cli.ok('version', 'add', 'clip-1', '--asset', take);
    cli.ok('gate', 'open', 'final', '--title', 'Deliver clip-1 v1?');
    // test.fake does not report its spelling check, so the user accepts it as not run.
    cli.ok('gate', 'resolve', 'final', 'accept-not-run', '--by', 'user');
    // After the user's pass, the agent adds a version the user never saw.
    cli.ok('version', 'add', 'clip-1', '--asset', source);
    const before = outputEvents(project).length;

    const results = [
      cli.json(
        ...['run', 'deliver.platform', '--source', source, '--platform', 'reels'],
        ...['--deliverable', 'clip-1'],
      ),
      cli.json('run', 'deliver.file', '--kind', 'rights', '--deliverable', 'rights-log'),
      cli.json('end'),
    ];

    for (const result of results) {
      expect(result).toMatchObject({
        status: 3,
        json: {
          refused: true,
          code: 'final_stale',
          message: expect.stringMatching(
            new RegExp(
              `^The user passed the final gate, but the run changed after that answer: clip-1 v2 \\(${source}\\) was added\\. .* To unblock: open the final gate again so the user sees the run as it is now \\(mycs gate open final --title <question>\\)`,
            ),
          ),
        },
      });
    }
    expect(outputEvents(project)).toHaveLength(before);
    expect(readdirSync(join(project, 'deliver'))).toEqual([]);

    cli.ok('gate', 'open', 'final', '--title', 'Deliver clip-1 v2?');
    cli.ok('gate', 'resolve', 'final', 'approve', '--by', 'user');
    expect(cli.json('end')).toMatchObject({ status: 0, json: { type: 'run.end' } });
  });

  it('refuses the end with final_stale when the agent turns a check that did not run to pass after the user approved', () => {
    const source = startRun('quick');
    const take = cli.ok('run', 'test.fake', '--source', source, '--slot', 'clip-1')[
      'asset_id'
    ] as string;
    cli.ok('version', 'add', 'clip-1', '--asset', take);
    cli.ok('gate', 'open', 'final', '--title', 'Deliver clip-1?');
    // The user approves, but does not accept the spelling check that did not run.
    cli.ok('gate', 'resolve', 'final', 'approve', '--by', 'user');
    expect(cli.json('end')).toMatchObject({ status: 3, json: { code: 'delivery_blocked' } });
    const spelling = (readEvents(project) as KnownEvent[]).find(
      (event) => event.type === 'check' && event.data.name === 'spelling',
    ) as KnownEvent & { type: 'check' };
    cli.ok(
      ...['check', 'record', '--id', spelling.data.id, '--asset', take, '--kind', 'measured'],
      ...['--name', 'spelling', '--verdict', 'pass'],
    );

    expect(cli.json('end')).toMatchObject({
      status: 3,
      json: {
        code: 'final_stale',
        message: expect.stringContaining(
          `check spelling ${spelling.data.id} on ${take} went from not_run to pass`,
        ),
      },
    });
    cli.ok('gate', 'open', 'final', '--title', 'Deliver clip-1? The spelling check now passes.');
    cli.ok('gate', 'resolve', 'final', 'approve', '--by', 'user');
    expect(cli.json('end')).toMatchObject({ status: 0, json: { type: 'run.end' } });
  });
});

describe('a free run ($0)', SLOW, () => {
  // Cuts the clip the run ships, records it as a reviewed version, and returns its asset id.
  const make = (): string => {
    const added = cli.ok('asset', 'add', talk(project), '--licence', 'own', '--source', 'test');
    const take = cli.ok(
      ...['run', 'video.cut', '--source', added['asset_id'] as string],
      ...['--in', '1', '--out', '3', '--slot', 'clip-1'],
    );
    const asset = take['asset_id'] as string;
    cli.ok('version', 'add', 'clip-1', '--asset', asset);
    review(asset);
    return asset;
  };
  const openEveryGate = (...gates: string[]) =>
    gates.map((gate) => cli.ok('gate', 'open', gate, '--title', `Go on past ${gate}?`));
  const deliver = (asset: string) =>
    cli.json(
      ...['run', 'deliver.file', '--kind', 'video', '--source', asset, '--deliverable', 'clip-1'],
    );

  it('goes from the brief to the delivery and the end with no gate that waits', () => {
    startRun('standard', 'checkpoints', '0');

    cli.ok('stage', 'W0');
    const opened = openEveryGate('brief');
    cli.ok('show', '--text', 'The brief in short');
    cli.ok('stage', 'W1');
    opened.push(...openEveryGate('concept-and-budget'));
    cli.ok('show', '--text', 'The concept');
    cli.ok('stage', 'W2');
    opened.push(...openEveryGate('storyboard'));
    cli.ok('show', '--text', 'The plan');
    cli.ok('stage', 'W3');
    const asset = make();
    opened.push(...openEveryGate('pilot-take', 'version', 'final'));
    const delivered = deliver(asset);

    expect(opened.map((gate) => gate['waiting'])).toEqual(Array(6).fill(false));
    expect(delivered, JSON.stringify(delivered)).toMatchObject({ status: 0 });
    cli.ok('end');
    expect(cli.ok('status', '--json')).toMatchObject({ ended: true, waiting: [] });
  });

  it('delivers and ends with no final gate opened at all, but not past a check that blocks', () => {
    startRun('standard', 'checkpoints', '0');
    const unreviewed = cli.json('end');
    const asset = make();
    const loud = (verdict: string) => [
      ...['check', 'record', '--asset', asset, '--kind', 'measured', '--name', 'loudness'],
      ...['--verdict', verdict],
    ];
    cli.ok(...loud('fail'));

    const blocked = deliver(asset);

    expect(unreviewed).toMatchObject({ status: 3, json: { code: 'review_missing' } });
    expect(blocked).toMatchObject({ status: 3, json: { code: 'delivery_blocked' } });
    cli.ok(...loud('pass'));
    expect(deliver(asset)).toMatchObject({ status: 0 });
    cli.ok('end');
  });

  it('asks at a gate the user set to ask, and at every gate under Steer', () => {
    startRun('standard', 'checkpoints', '0');
    cli.ok('gates', 'set', '--gate', 'storyboard', '--mode', 'ask', '--by', 'user');
    expect(cli.ok('gate', 'open', 'storyboard', '--title', PLAN_TITLE)).toMatchObject({
      waiting: true,
    });

    cli.ok(
      ...['run', 'start', '--title', 'Step by step', '--size', 'standard'],
      ...['--budget', '0', '--gates', 'steer', '--by', 'user'],
    );
    expect(cli.ok('gate', 'open', 'brief', '--title', 'Right brief?')).toMatchObject({
      waiting: true,
    });
  });

  it('asks the user before the first paid call once the user gives it a budget', () => {
    startRun('standard', 'checkpoints', '0');
    cli.ok('stage', 'W1');
    openEveryGate('concept-and-budget');
    cli.ok('show', '--text', 'The concept');
    cli.ok('stage', 'W2');
    const pay = () => cli.json('spend', 'reserve', '--provider', 'example', '--usd', '1');

    const free = pay();
    cli.ok('budget', 'set', '5', '--by', 'user');
    const raised = pay();
    const [asked] = openEveryGate('concept-and-budget');
    cli.ok('gate', 'resolve', 'concept-and-budget', 'approve', '--by', 'user');

    expect(free).toMatchObject({ status: 3, json: { code: 'over_budget' } });
    expect(raised).toMatchObject({ status: 3, json: { code: 'concept_gate_not_passed' } });
    expect(asked).toMatchObject({ waiting: true });
    expect(pay()).toMatchObject({ status: 0 });
  });
});

describe('a gate the user still has a say in, when the run is free ($0)', SLOW, () => {
  // A log from before free runs stopped asking: the final gate opened and waited for the user.
  const openFinalInLog = (...options: string[]) =>
    appendEvent(project, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'final', title: 'Ship it?', options },
    });
  // Records a version whose spelling check did not run, which blocks its delivery.
  const versionNotChecked = (source: string): string => {
    const take = cli.ok('run', 'test.fake', '--source', source, '--slot', 'clip-1');
    const asset = take['asset_id'] as string;
    cli.ok('version', 'add', 'clip-1', '--asset', asset);
    return asset;
  };
  const deliver = (asset: string) =>
    cli.json(
      ...['run', 'deliver.file', '--kind', 'archive', '--source', asset],
      ...['--deliverable', 'clip-1'],
    );

  it('keeps an open final gate for the user: the agent cannot accept a check that did not run', () => {
    const asset = versionNotChecked(startRun('quick', 'checkpoints', '0'));
    openFinalInLog('approve', 'notes', 'accept-not-run');
    const before = readEvents(project).length;

    const agent = cli.json('gate', 'resolve', 'final', 'accept-not-run', '--by', 'agent');
    const end = cli.json('end');
    const held = deliver(asset);
    const waiting = cli.ok('status', '--json')['waiting'];

    expect(agent).toMatchObject({ status: 3, json: { code: 'needs_user' } });
    expect(end).toMatchObject({ status: 3, json: { code: 'gate_open' } });
    expect(held).toMatchObject({ status: 3, json: { code: 'gate_open' } });
    expect(waiting).toMatchObject([{ gate: 'final' }]);
    expect(readEvents(project)).toHaveLength(before);

    cli.ok('gate', 'resolve', 'final', 'accept-not-run', '--by', 'user');
    cli.ok('end');
  });

  it.each(['reject', 'notes'])(
    'does not go past a final gate the user answered with %s, until they pass it',
    (answer) => {
      const asset = startRun('quick', 'checkpoints', '0');
      cli.ok('version', 'add', 'clip-1', '--asset', asset);
      openFinalInLog();
      cli.ok('gate', 'resolve', 'final', answer, '--by', 'user');

      const end = cli.json('end');
      const delivery = deliver(asset);
      const again = cli.ok('gate', 'open', 'final', '--title', 'Ship it now?');

      expect(end).toMatchObject({ status: 3, json: { code: 'final_missing' } });
      expect(delivery).toMatchObject({ status: 3, json: { code: 'final_missing' } });
      expect(again).toMatchObject({ waiting: true });

      cli.ok('gate', 'resolve', 'final', 'approve', '--by', 'user');
      cli.ok('end');
    },
  );

  it('keeps waiting at a gate that was open when the user lowered the budget to $0', () => {
    waitAtStoryboard();
    cli.ok('budget', 'set', '0', '--by', 'user');

    const agent = cli.json('gate', 'resolve', 'storyboard', 'approve', '--by', 'agent');
    const past = cli.json('stage', 'W3');

    expect(agent).toMatchObject({ status: 3, json: { code: 'needs_user' } });
    expect(past).toMatchObject({ status: 3, json: { code: 'gate_open' } });

    cli.ok('gate', 'resolve', 'storyboard', 'approve', '--by', 'user');
    cli.ok('stage', 'W3');
    expect(cli.ok('gate', 'open', 'pilot-take', '--title', 'Go on?')).toMatchObject({
      waiting: false,
    });
  });
});

describe('something to see before the next step', SLOW, () => {
  it('refuses a later stage with nothing_shown until the user can see something, or reads why not', () => {
    const source = startRun('quick', 'checkpoints', '0');
    cli.ok('stage', 'W2');
    cli.ok('run', 'test.fake', '--source', source);
    const before = readEvents(project).length;

    const refused = cli.json('stage', 'W3');
    expect(refused).toMatchObject({
      status: 3,
      json: { refused: true, code: 'nothing_shown', message: expect.stringContaining('mycs show') },
    });
    expect(readEvents(project)).toHaveLength(before);

    cli.ok('show', '--text', 'Two moments');
    cli.ok('stage', 'W3');
    cli.ok('stage', 'W4', '--nothing-to-show', 'The cuts are the ones you gave me');
    expect(readEvents(project).at(-1)?.data).toEqual({
      stage: 'W4',
      nothing_to_show: 'The cuts are the ones you gave me',
    });
    expect(cli.json('stage', 'W5', '--nothing-to-show', ' ')).toMatchObject({ status: 1 });
    cli.ok('stage', 'W3');
    cli.ok('end');
  });

  it('names a gate that waits first, since only the user can open that way', () => {
    startRun('standard');
    cli.ok('stage', 'W2');
    cli.ok('gate', 'open', 'storyboard', '--title', PLAN_TITLE);

    expect(cli.json('stage', 'W3')).toMatchObject({ status: 3, json: { code: 'gate_open' } });
  });
});

describe('a log with an open gate and an end', SLOW, () => {
  it('shows the gate as closed, not waiting, on the ended run', () => {
    startRun('quick');
    // A log written before the end was held: the gate opened, then the run ended.
    appendEvent(project, {
      run: 'r1',
      by: 'agent',
      type: 'gate.open',
      data: { gate: 'storyboard', title: PLAN_TITLE, options: [] },
    });
    appendEvent(project, { run: 'r1', by: 'agent', type: 'run.end', data: {} });

    const status = cli.ok('status', '--json');
    const text = cli.text('status');

    expect(status).toMatchObject({ ended: true, waiting: [] });
    expect(text.stdout.split('\n')[0]).toBe('Nothing waiting.');
    expect(cli.json('wait', '--timeout', '1')).toMatchObject({ json: { status: 'ended' } });
  });
});
