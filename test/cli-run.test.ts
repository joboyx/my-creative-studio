import { appendFileSync, existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appendEvent, fold, readEvents } from '../src/core/index.js';
import { cliRunner } from './cli/bundle.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

let project: string;
let home: string;

beforeEach(() => {
  project = makeTempDir('mycs-run-');
  home = makeTempDir('mycs-home-');
});

afterEach(() => {
  removeTempDir(project);
  removeTempDir(home);
});

const {
  at: mycsAt,
  text: mycsText,
  json: mycs,
  ok,
  start: mycsAsync,
} = cliRunner({ project: () => project, home: () => home });

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Starts a run with the preset and budget the user picked (the agent relays them with --by user).
 */
function startRun(gates: string, budget = '20'): void {
  ok('init');
  ok(
    'run',
    'start',
    '--title',
    'Launch cut',
    '--size',
    'standard',
    '--budget',
    budget,
    '--gates',
    gates,
    '--by',
    'user',
  );
}

function approveConcept(): void {
  ok('stage', 'W1');
  ok(
    'gate',
    'open',
    'concept-and-budget',
    '--title',
    'Pick a concept',
    '--options',
    'night-drive,notes',
  );
  ok('gate', 'resolve', 'concept-and-budget', 'night-drive', '--by', 'user');
}

describe('a run driven through the CLI', SLOW, () => {
  it('runs the sample job from the brief to a pilot take that waits for the user', async () => {
    writeFileSync(join(project, 'brief.json'), JSON.stringify({ goal: 'Launch' }));

    expect(ok('init')).toEqual({ project });
    expect(
      ok(
        'run',
        'start',
        '--title',
        'Launch cut',
        '--size',
        'standard',
        '--budget',
        '20',
        '--gates',
        'steer',
        '--workflow',
        'clips',
        '--by',
        'user',
      ),
    ).toEqual({ run: 'r1' });
    ok('stage', 'W0');
    ok('doc', 'put', 'brief', 'brief', '--file', 'brief.json', '--title', 'Brief');
    expect(ok('gate', 'open', 'brief', '--title', 'Approve the brief?')).toMatchObject({
      waiting: true,
      gate: 'brief',
    });
    ok('gate', 'resolve', 'brief', 'approve', '--by', 'user');
    approveConcept();
    ok('show', '--text', 'Night drive: a city at 3 am', '--title', 'The concept');
    ok(
      'promise',
      'lock',
      '--provider',
      'example',
      '--model',
      'video-1',
      '--length',
      '30',
      '--format',
      '9:16',
      '--motion',
      'live action',
    );
    ok('say', 'Promise locked: 9:16, 30 s', '--why', 'The concept gate passed');
    ok('stage', 'W2');
    const frames = ok(
      'spend',
      'reserve',
      '--provider',
      'example',
      '--model',
      'frames-1',
      '--usd',
      '1.20',
    );
    ok('spend', 'settle', String(frames['call']), '--usd', '1.20');
    ok('stage', 'W3', '--nothing-to-show', 'The frames are drafts');
    const pilot = ok('spend', 'reserve', '--provider', 'example', '--usd', '3.60');
    ok('spend', 'settle', String(pilot['call']), '--usd', '3.60');
    ok('gate', 'open', 'pilot-take', '--title', 'Pilot take for shot 2 is ready');
    ok('spend', 'reserve', '--provider', 'example', '--usd', '1.20');

    expect(ok('wait', '--timeout', '1')).toEqual({
      status: 'waiting',
      run: 'r1',
      gate: 'pilot-take',
      title: 'Pilot take for shot 2 is ready',
      options: ['approve', 'notes', 'reject'],
    });

    const waiting = mycsAsync('wait', '--timeout', '15');
    // Give the wait time to start watching, so the answer arrives while it waits.
    await delay(500);
    ok('gate', 'resolve', 'pilot-take', 'approve', '--by', 'user', '--note', 'Keep the light');
    expect(await waiting).toEqual({
      status: 0,
      json: {
        status: 'resolved',
        run: 'r1',
        gate: 'pilot-take',
        answer: 'approve',
        note: 'Keep the light',
      },
      stderr: '',
    });

    const state = fold(readEvents(project));
    expect(state).toMatchObject({
      run: 'r1',
      title: 'Launch cut',
      budgetUsd: 20,
      workflow: 'clips',
      stage: 'W3',
      stages: ['W0', 'W1', 'W2', 'W3'],
      openGates: [],
      spend: { settledUsd: 4.8, reservedUsd: 1.2 },
      paused: false,
    });
    expect(state.resolvedGates.map(({ gate, answer, by }) => ({ gate, answer, by }))).toEqual([
      { gate: 'brief', answer: 'approve', by: 'user' },
      { gate: 'concept-and-budget', answer: 'night-drive', by: 'user' },
      { gate: 'pilot-take', answer: 'approve', by: 'user' },
    ]);
    expect(state.docs['brief']).toMatchObject({ title: 'Brief', body: { goal: 'Launch' } });
    expect(state.promise).toMatchObject({
      provider: 'example',
      lengthS: 30,
      motion: 'live action',
    });
  }, 15_000);

  it('refuses a paid call before the concept gate passes, with exit code 3', () => {
    startRun('checkpoints');

    const result = mycs('spend', 'reserve', '--provider', 'example', '--usd', '1');

    expect(result).toMatchObject({
      status: 3,
      json: { refused: true, code: 'concept_gate_not_passed' },
    });
    expect(fold(readEvents(project)).spend.byCall).toEqual({});
  });

  it('refuses a paid call over the budget, with exit code 3', () => {
    startRun('checkpoints', '5');
    approveConcept();

    expect(mycs('spend', 'reserve', '--provider', 'example', '--usd', '4')).toMatchObject({
      status: 0,
    });
    expect(mycs('spend', 'reserve', '--provider', 'example', '--usd', '2')).toMatchObject({
      status: 3,
      json: { refused: true, code: 'over_budget' },
    });
  });

  it('refuses agent changes of who decides or how much may be spent, with exit code 3', () => {
    // A home budget, so a run start with --gates alone gets as far as the authority check.
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ budget_usd: 5 }));
    startRun('checkpoints', '5');
    ok('pause', '--by', 'user');
    const refusals = [
      ['budget', 'set', '50', '--by', 'agent'],
      ['gates', 'set', '--preset', 'autopilot', '--by', 'agent'],
      ['gates', 'set', '--gate', 'concept-and-budget', '--mode', 'auto', '--by', 'agent'],
      ['resume'],
      ['stop', '--reason', 'Stuck'],
      ['run', 'start', '--title', 'Again', '--size', 'standard', '--gates', 'autopilot'],
      ['run', 'start', '--title', 'Again', '--size', 'standard', '--budget', '900'],
    ];

    for (const args of refusals) {
      expect(mycs(...args), `mycs ${args.join(' ')}`).toMatchObject({
        status: 3,
        json: { refused: true, code: 'needs_user', message: expect.stringContaining('--by user') },
      });
    }
    const events = readEvents(project);
    expect(events.map((event) => event.type)).toEqual(['run.start', 'run.pause']);
    expect(fold(events)).toMatchObject({ budgetUsd: 5, paused: true });
  });

  it('takes the preset and budget of the home settings when the agent starts a run', () => {
    writeFileSync(
      join(home, 'settings.json'),
      JSON.stringify({ budget_usd: 12, gates: { preset: 'steer' } }),
    );
    ok('init');

    ok('run', 'start', '--title', 'Launch cut', '--size', 'standard');

    expect(readEvents(project)[0]).toMatchObject({ by: 'studio', type: 'run.start' });
    expect(fold(readEvents(project))).toMatchObject({
      budgetUsd: 12,
      gates: { preset: 'steer' },
    });
  });

  it.each(['0x10', '1e3', '-1', 'Infinity', '1.'])('refuses %s as a dollar amount', (usd) => {
    startRun('checkpoints');

    const result = mycsText('spend', 'reserve', '--provider', 'example', '--usd', usd);

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: expect.stringContaining('must be a dollar amount such as 12 or 1.20'),
    });
  });

  it('pauses the run when a settled cost goes over the budget, until the user raises it', () => {
    startRun('checkpoints', '5');
    approveConcept();
    const { call } = ok('spend', 'reserve', '--provider', 'example', '--usd', '4');
    const reserve = () => mycs('spend', 'reserve', '--provider', 'example', '--usd', '1');

    expect(ok('spend', 'settle', String(call), '--usd', '6')).toMatchObject({
      paused: { code: 'over_budget' },
    });
    expect(ok('wait', '--timeout', '1')).toMatchObject({ status: 'paused' });
    expect(reserve()).toMatchObject({ status: 3, json: { code: 'run_paused' } });

    ok('resume', '--by', 'user');
    const stopped = reserve();
    expect(stopped).toMatchObject({ status: 3, json: { code: 'production_stopped' } });
    expect(stopped.json?.['message']).toContain('mycs budget set <usd> --by user');

    ok('budget', 'set', '20', '--by', 'user');
    expect(reserve()).toMatchObject({ status: 0 });
    expect(fold(readEvents(project)).budgetUsd).toBe(20);
  });

  it('pauses for the user at a production stop also when the agent had paused', () => {
    startRun('checkpoints', '5');
    approveConcept();
    const { call } = ok('spend', 'reserve', '--provider', 'example', '--usd', '4');
    ok('pause', '--reason', 'Waiting for a render');

    expect(ok('spend', 'settle', String(call), '--usd', '6')).toMatchObject({
      paused: { code: 'over_budget' },
    });
    expect(mycs('resume')).toMatchObject({ status: 3, json: { code: 'needs_user' } });
    expect(fold(readEvents(project))).toMatchObject({ paused: true, pausedBy: 'studio' });
  });

  it('treats provider names in spend and in spend_caps as one, whatever their case', () => {
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ spend_caps: { replicate: 2 } }));
    startRun('checkpoints');
    approveConcept();

    expect(mycs('spend', 'reserve', '--provider', 'Replicate', '--usd', '3')).toMatchObject({
      status: 3,
      json: { code: 'over_provider_cap' },
    });
    ok('spend', 'reserve', '--provider', ' REPLICATE ', '--usd', '1.50');
    expect(Object.values(fold(readEvents(project)).spend.byCall)).toMatchObject([
      { provider: 'replicate', reservedUsd: 1.5 },
    ]);
  });

  it('says a changed promise needs the concept and budget again', () => {
    startRun('checkpoints');
    const lock = (length: string) =>
      ok(
        'promise',
        'lock',
        '--provider',
        'example',
        '--model',
        'video-1',
        '--length',
        length,
        '--format',
        '9:16',
        '--motion',
        'live action',
      );

    expect(lock('30')).not.toHaveProperty('swap');
    expect(lock('30')).not.toHaveProperty('swap');
    expect(lock('60')).toMatchObject({ swap: true, needs: 'concept-and-budget' });
  });

  it('starts a quick job with no budget and refuses its paid calls', () => {
    ok('init');
    ok('run', 'start', '--title', 'Teaser', '--size', 'quick');
    ok('stage', 'W3');

    expect(mycs('spend', 'reserve', '--provider', 'example', '--usd', '1')).toMatchObject({
      status: 3,
      json: { code: 'size_quick', message: expect.stringContaining('--size standard') },
    });
    expect(fold(readEvents(project)).budgetUsd).toBe(0);
  });

  it('passes a gate in auto mode at once and does not wait', () => {
    startRun('autopilot');

    expect(ok('gate', 'open', 'brief', '--title', 'Approve the brief?')).toMatchObject({
      waiting: false,
      mode: 'auto',
    });
    expect(ok('wait', '--timeout', '5')).toEqual({
      status: 'resolved',
      run: 'r1',
      gate: 'brief',
      answer: 'auto',
      note: null,
    });
    const state = fold(readEvents(project));
    expect(state.openGates).toEqual([]);
    expect(state.feed.at(-1)).toMatchObject({ by: 'studio', text: 'Auto-approved brief' });
  });

  it('says to start a run when the project has none', () => {
    ok('init');

    const result = mycs('stage', 'W0');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toEqual({
      error: expect.stringContaining('no run'),
      hint: expect.stringContaining('mycs run start'),
    });
  });

  it('runs the gate.open hook of the home settings', async () => {
    const marker = join(home, 'gate-open.json');
    // Written last, so the capture is complete and the hook runner is about to exit.
    const done = join(home, 'hook-done');
    // A node script, so the hook runs the same through /bin/sh and cmd.exe.
    const script = join(home, 'capture.mjs');
    writeFileSync(
      script,
      [
        "import { readFileSync, writeFileSync } from 'node:fs';",
        "writeFileSync(process.argv[2], readFileSync(0, 'utf8'));",
        "writeFileSync(process.argv[3], '');",
      ].join('\n'),
    );
    const command = [process.execPath, script, marker, done].map((part) => `"${part}"`).join(' ');
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ hooks: { 'gate.open': command } }));
    startRun('steer');

    ok('gate', 'open', 'brief', '--title', 'Approve the brief?');

    for (let tries = 0; tries < 50 && !existsSync(done); tries += 1) {
      await delay(100);
    }
    expect(JSON.parse(readFileSync(marker, 'utf8'))).toMatchObject({
      type: 'gate.open',
      data: { gate: 'brief' },
    });
  });
});

describe('gate answers', SLOW, () => {
  it('refuses an agent answer at an ask gate and keeps the gate open', () => {
    startRun('checkpoints');
    ok('stage', 'W1');
    ok('gate', 'open', 'concept-and-budget', '--title', 'Approve $20?', '--options', 'approve');

    const answer = mycs('gate', 'resolve', 'concept-and-budget', 'approve', '--by', 'agent');

    expect(answer).toMatchObject({ status: 3, json: { refused: true, code: 'needs_user' } });
    expect(answer.json?.['message']).toContain(
      'mycs gate resolve concept-and-budget <answer> --by user',
    );
    expect(fold(readEvents(project)).openGates.map((open) => open.gate)).toEqual([
      'concept-and-budget',
    ]);
    expect(mycs('spend', 'reserve', '--provider', 'example', '--usd', '1')).toMatchObject({
      status: 3,
      json: { code: 'concept_gate_not_passed' },
    });
  });

  it('needs --by on gate resolve', () => {
    startRun('steer');
    ok('gate', 'open', 'brief', '--title', 'Approve the brief?');

    const result = mycsText('gate', 'resolve', 'brief', 'approve');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({ error: expect.stringContaining('--by') });
  });

  it('refuses an answer to a gate that is not open, also a second answer', () => {
    startRun('steer');

    expect(mycs('gate', 'resolve', 'brief', 'approve', '--by', 'user')).toMatchObject({
      status: 3,
      json: { refused: true, code: 'gate_not_open' },
    });
    ok('gate', 'open', 'brief', '--title', 'Approve the brief?');
    ok('gate', 'resolve', 'brief', 'approve', '--by', 'user');
    expect(mycs('gate', 'resolve', 'brief', 'reject', '--by', 'user')).toMatchObject({
      status: 3,
      json: { code: 'gate_not_open' },
    });
  });

  it('refuses an answer that is not an option of the gate', () => {
    startRun('steer');
    ok('gate', 'open', 'concept-and-budget', '--title', 'Pick one', '--options', 'night-drive');

    expect(
      mycs('gate', 'resolve', 'concept-and-budget', 'city-lights', '--by', 'user'),
    ).toMatchObject({
      status: 3,
      json: {
        code: 'answer_not_allowed',
        message: expect.stringContaining('night-drive, notes, reject'),
      },
    });
    ok('gate', 'resolve', 'concept-and-budget', 'notes', '--by', 'user');
  });
});

describe('delivery', SLOW, () => {
  /**
   * Records a check that did not run, as a check tool would, and the passed review that a
   * standard run needs before its final gate.
   */
  function checkNotRun(): void {
    const run = readEvents(project).findLast((event) => event.type === 'run.start')?.run ?? '';
    appendEvent(project, {
      run,
      by: 'studio',
      type: 'check',
      data: { id: 'ck_loud', kind: 'measured', name: 'loudness', verdict: 'not_run' },
    });
    appendEvent(project, {
      run,
      by: 'agent',
      type: 'check',
      data: { id: 'ck_review', kind: 'reviewed', name: 'reviewer', verdict: 'pass' },
    });
  }

  it('refuses to end the run while a check did not run, until the user accepts it', () => {
    startRun('checkpoints');
    checkNotRun();

    const refused = mycs('end');
    ok('gate', 'open', 'final', '--title', 'Ship the cut?');
    const waiting = ok('status', '--json')['waiting'] as { options: string[] }[];
    ok('gate', 'resolve', 'final', 'accept-not-run', '--by', 'user');

    expect(refused).toMatchObject({
      status: 3,
      json: {
        refused: true,
        code: 'delivery_blocked',
        message: expect.stringContaining('loudness ck_loud (not_run)'),
      },
    });
    expect(waiting[0]?.options).toEqual(['approve', 'notes', 'accept-not-run', 'reject']);
    expect(ok('end')).toMatchObject({ type: 'run.end' });
  });
});

describe('wait on a paused run', SLOW, () => {
  it('blocks until a gate gets an answer instead of returning paused at once', async () => {
    startRun('steer');
    ok('gate', 'open', 'brief', '--title', 'Approve the brief?');
    ok('pause', '--by', 'user');

    const started = Date.now();
    const waiting = mycsAsync('wait', '--timeout', '10');
    await delay(700);
    ok('gate', 'resolve', 'brief', 'approve', '--by', 'user');
    const result = await waiting;

    expect(Date.now() - started).toBeGreaterThanOrEqual(700);
    expect(result.json).toEqual({
      status: 'resolved',
      run: 'r1',
      gate: 'brief',
      answer: 'approve',
      note: null,
    });
  });
});

describe('project folder', SLOW, () => {
  it('refuses to write to a folder that is not a studio project', () => {
    const result = mycsText('run', 'start', '--title', 'T', '--size', 'quick');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toEqual({
      error: `${project} is not a studio project (no .my-creative-studio folder)`,
      hint: `run mycs init ${project} first`,
    });
    expect(existsSync(join(project, '.my-creative-studio'))).toBe(false);
  });
});

describe('settings at run start', SLOW, () => {
  it('applies each gates.overrides entry over the preset', () => {
    writeFileSync(
      join(home, 'settings.json'),
      JSON.stringify({
        budget_usd: 20,
        gates: { preset: 'checkpoints', overrides: { 'pilot-take': 'ask' } },
      }),
    );
    ok('init');
    ok('run', 'start', '--title', 'Launch cut', '--size', 'standard');

    // Checkpoints alone passes pilot-take; the override makes it ask.
    expect(ok('gate', 'open', 'pilot-take', '--title', 'Pilot take is ready')).toMatchObject({
      waiting: true,
    });
    expect(fold(readEvents(project)).gates).toEqual({
      preset: 'checkpoints',
      modes: { 'pilot-take': 'ask' },
    });
  });
});

describe('read-only commands through the bundle', SLOW, () => {
  function waitingRun(): void {
    startRun('steer');
    ok('gate', 'open', 'brief', '--title', 'Approve the brief?');
  }

  it('shows the run and its waiting gate for status --project', () => {
    waitingRun();

    const result = mycsAt(home, 'status', '--json', '--project', project);

    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      run: 'r1',
      waiting: [
        { gate: 'brief', title: 'Approve the brief?', options: ['approve', 'notes', 'reject'] },
      ],
    });
  });

  it('shows the run for status run inside the project with no flag', () => {
    waitingRun();

    const result = mycsText('status');

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Run r1 · Launch cut');
  });

  /*
   * setup and doctor in a new studio home test the hardware encoders and the GPU of the machine:
   * 1.3 s on the Ubuntu CI runner, 8 s on Windows, and 42 s on the macOS runner (a virtual
   * machine with VideoToolbox) while the other test files run; 4 s on a laptop. So 90 s.
   */
  it('writes the starter settings of the studio home with setup --yes --json', () => {
    const result = mycs('setup', '--yes', '--json');

    const file = join(home, 'settings.json');
    expect(result.json).toMatchObject({ home, settings_path: file, written: true });
    expect(Array.isArray(result.json?.['missing'])).toBe(true);
    // The bundle in dist/ must find the installed schema and copy it next to the settings.
    const settings = JSON.parse(readFileSync(file, 'utf8')) as { $schema: string };
    expect(settings.$schema).toBe('./settings.schema.json');
    expect(existsSync(join(home, settings.$schema))).toBe(true);
    const checks = mycs('doctor', '--json').json as unknown as { id: string; status: string }[];
    expect(checks.find((check) => check.id === 'settings')?.status).toBe('ok');
  }, 90_000);

  it('writes no budget with setup --yes, so a standard run starts free, and only the user raises it', () => {
    mycs('setup', '--yes', '--json');
    mycs('init');

    const settings = JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8')) as object;
    const start = mycs('run', 'start', '--title', 'No budget yet', '--size', 'standard');

    expect(settings).not.toHaveProperty('budget_usd');
    expect(start).toMatchObject({ status: 0, json: { run: 'r1' } });
    expect(mycs('status', '--json').json).toMatchObject({ spend: { budget: 0, left: 0 } });
    expect(mycs('budget', 'set', '5', '--by', 'agent')).toMatchObject({
      status: 3,
      json: { code: 'needs_user' },
    });
    expect(fold(readEvents(project)).budgetUsd).toBe(0);
  });
});

describe('parallel writers', SLOW, () => {
  it('accepts only the reservations that fit the budget', async () => {
    startRun('checkpoints', '5');
    approveConcept();

    const results = await Promise.all(
      [1, 2, 3, 4].map(() => mycsAsync('spend', 'reserve', '--provider', 'example', '--usd', '4')),
    );

    expect(results.filter((result) => result.status === 0)).toHaveLength(1);
    expect(results.filter((result) => result.status === 3).map((result) => result.json)).toEqual(
      Array(3).fill(expect.objectContaining({ refused: true, code: 'over_budget' })),
    );
    expect(fold(readEvents(project)).spend.reservedUsd).toBe(4);
  });

  it('gives parallel run starts distinct run ids', async () => {
    ok('init');

    const results = await Promise.all(
      [1, 2, 3, 4].map(() => mycsAsync('run', 'start', '--title', 'Variant', '--size', 'quick')),
    );

    expect(results.map((result) => result.json?.['run']).sort()).toEqual(['r1', 'r2', 'r3', 'r4']);
  });

  it('takes over a lock left by a crashed process', () => {
    ok('init');
    const lock = join(project, '.my-creative-studio', 'log.lock');
    writeFileSync(lock, '{"pid":1}\n');
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);

    const started = Date.now();
    expect(ok('run', 'start', '--title', 'T', '--size', 'quick')).toEqual({
      run: 'r1',
    });
    expect(Date.now() - started).toBeLessThan(4000);
    expect(existsSync(lock)).toBe(false);
  });
});

describe('errors', SLOW, () => {
  it('ends a wait with a JSON error when the log gets a bad line', async () => {
    startRun('steer');
    ok('gate', 'open', 'brief', '--title', 'Approve the brief?');

    const waiting = mycsAsync('wait', '--timeout', '10');
    await delay(500);
    appendFileSync(join(project, '.my-creative-studio', 'events.jsonl'), 'not json\n');
    const result = await waiting;

    // run.start and gate.open are lines 1 and 2; the bad line is line 3.
    const log = join(project, '.my-creative-studio', 'events.jsonl');
    expect(result).toMatchObject({ status: 1, json: undefined });
    expect(JSON.parse(result.stderr)).toEqual({
      error: 'line 3: not valid JSON',
      hint: `fix or remove line 3 of ${log}`,
    });
  });

  it.each([
    [['nope'], "unknown command 'nope'", 'mycs --help'],
    [['stage', 'W0', '--bogus'], "unknown option '--bogus'", 'mycs stage --help'],
    [['stage'], 'missing required argument', 'mycs stage --help'],
    [['stage', 'W9'], "'W9' is invalid", 'mycs stage --help'],
    // The tool ids follow start, in registry order.
    [
      ['run'],
      'mycs run needs a command',
      'mycs run <start|audio.beats|audio.clean|audio.mix|audio.separate|avatar.generate|captions.burn|captions.make|deliver.file|deliver.platform|design.render|frames.contact|image.crop|image.cutout|image.edit|image.format|image.generate|image.upscale|motion.preview|motion.render|music.generate|scene.detect|scene3d.build|scene3d.render|scene3d.still|sfx.generate|source.get|source.search|speech.design|speech.dub|speech.generate|speech.transcribe|subtitles.make|video.assemble|video.cut|video.generate|video.lipsync|video.probe|video.reframe|video.search|video.zoom>',
    ],
    [['spend'], 'mycs spend needs a command', 'mycs spend <reserve|settle|release>'],
    [['gate'], 'mycs gate needs a command', 'mycs gate <open|resolve>'],
  ])('reports the usage error of mycs %j as one JSON line', (args, error, hint) => {
    const result = mycsText(...args);

    expect(result).toMatchObject({ status: 1, stdout: '' });
    expect(result.stderr.trim().split('\n')).toHaveLength(1);
    expect(JSON.parse(result.stderr)).toEqual({
      error: expect.stringContaining(error),
      hint: expect.stringContaining(hint),
    });
  });
});

describe('composed blocks', SLOW, () => {
  const clip = {
    id: 'c1',
    title: 'The lighthouse keeper',
    in_s: 62.5,
    out_s: 91,
    hook: 'Nobody had seen the light go out in forty years',
    why: 'A complete story in under 30 seconds',
  };

  function putFile(name: string, body: unknown, ...args: string[]) {
    writeFileSync(join(project, name), typeof body === 'string' ? body : JSON.stringify(body));
    return mycs('doc', 'put', ...args, '--file', name);
  }

  function docPuts() {
    return readEvents(project).filter((event) => event.type === 'doc.put');
  }

  it('writes a clips plan as a storyboard block', () => {
    startRun('steer');

    expect(putFile('plan.json', { rows: [clip] }, 'storyboard', 'plan')).toMatchObject({
      status: 0,
      json: { type: 'doc.put', block: 'storyboard', block_id: 'plan' },
    });
    expect(docPuts()).toMatchObject([{ data: { block: 'storyboard', body: { rows: [clip] } } }]);
  });

  it('refuses a clips plan whose clip ends before it starts, and writes nothing', () => {
    startRun('steer');

    const result = putFile('plan.json', { rows: [{ ...clip, out_s: 10 }] }, 'storyboard', 'plan');

    expect(result).toMatchObject({ status: 1, stdout: '' });
    expect(JSON.parse(result.stderr)).toEqual({
      error: expect.stringMatching(/out_s must be greater than in_s .*at rows\[0\]\.out_s/),
      hint: expect.stringContaining('schemas/blocks.schema.json'),
    });
    expect(docPuts()).toEqual([]);
  });

  it('refuses a Markdown card given as JSON data', () => {
    startRun('steer');

    const result = putFile('notes.json', { markdown: '# Notes' }, 'card', 'notes');

    expect(result).toMatchObject({ status: 1, stdout: '' });
    expect(JSON.parse(result.stderr)).toMatchObject({ error: expect.stringContaining('card') });
  });

  it('keeps any body for a block type with no body schema', () => {
    startRun('steer');

    expect(putFile('vo.json', { lines: [{ at_s: 0, text: 'Hello' }] }, 'script', 'vo').status).toBe(
      0,
    );
    expect(docPuts()).toMatchObject([{ data: { block: 'script' } }]);
  });

  it('shows an example for each typed block in the doc put help', () => {
    const { stdout } = mycsText('doc', 'put', '--help');

    for (const block of ['brief', 'concepts', 'storyboard', 'card', 'html']) {
      expect(stdout).toMatch(new RegExp(`\\$ mycs doc put ${block} `));
    }
  });
});

describe('CLI help', SLOW, () => {
  it('lists every run command in mycs --help', () => {
    const { stdout } = mycsText('--help');

    for (const command of [
      'init',
      'run start',
      'stage',
      'say',
      'doc put',
      'pause',
      'resume',
      'stop',
      'end',
      'promise lock',
      'gates set',
      'gate open',
      'gate resolve',
      'wait',
      'spend reserve',
      'spend settle',
      'spend release',
      'budget set',
      'asset add',
      'asset status',
      'check record',
      'version add',
      'tools',
      'status',
      'doctor',
      'setup',
    ]) {
      expect(stdout).toMatch(new RegExp(`^  ${command} `, 'm'));
    }
  });

  it('ends mycs --help with the flow: the money gate and how the user answers', () => {
    const { stdout } = mycsText('--help');

    expect(stdout).toContain('\nFlow:\n');
    expect(stdout).toContain('The concept-and-budget gate guards money');
    expect(stdout).toContain('mycs gate resolve <gate> <answer> --by user');
    expect(stdout).toContain('Never answer for the user');
  });

  it('shows an example in the help of a command', () => {
    expect(mycsText('gate', 'open', '--help').stdout).toContain('Example:\n  $ mycs gate open');
  });
});
