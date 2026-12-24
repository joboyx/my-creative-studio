import { describe, expect, it } from 'vitest';
import { type CheckVerdict, fold } from '../../../src/core/index.js';
import {
  assetBlockers,
  checkDelivery,
  checkFinalGate,
  checkRedelivery,
  checkSourceDelivery,
  finalPassChanges,
  checkIdFor,
  deliveryBlockers,
  gateOptions,
} from '../../../src/core/rules/index.js';
import { ev } from '../builders.js';

function check(id: string, verdict: CheckVerdict, asset?: string) {
  const name = id.replace(/^ck_/, '');
  const data = { id, kind: 'measured' as const, name, verdict };
  return ev('check', asset === undefined ? data : { ...data, asset }, { by: 'studio' });
}

const acceptNotRun = ev(
  'gate.resolve',
  { gate: 'final', answer: 'accept-not-run' },
  { by: 'user' },
);

function blockerIds(events: Parameters<typeof fold>[0]) {
  return deliveryBlockers(fold(events)).map((blocker) => blocker.id);
}

describe('deliveryBlockers', () => {
  it('blocks on checks that failed or did not run, and not on passes', () => {
    expect(
      blockerIds([check('ck_size', 'pass'), check('ck_loud', 'not_run'), check('ck_peak', 'fail')]),
    ).toEqual(['ck_loud', 'ck_peak']);
  });

  it('stops blocking on a not-run check once the user accepts it at the final gate', () => {
    const events = [check('ck_loud', 'not_run'), check('ck_peak', 'fail')];

    expect(blockerIds([...events, acceptNotRun])).toEqual(['ck_peak']);
  });

  it('ignores other answers and other gates', () => {
    const events = [
      check('ck_loud', 'not_run'),
      ev('gate.resolve', { gate: 'final', answer: 'approve' }, { by: 'user' }),
      ev('gate.resolve', { gate: 'version', answer: 'accept-not-run' }, { by: 'user' }),
    ];

    expect(blockerIds(events)).toEqual(['ck_loud']);
  });

  it('blocks again on a not-run result recorded after the acceptance', () => {
    const events = [check('ck_loud', 'not_run'), acceptNotRun, check('ck_loud', 'not_run')];

    expect(blockerIds(events)).toEqual(['ck_loud']);
  });

  it('uses the latest verdict of a check', () => {
    expect(blockerIds([check('ck_loud', 'not_run'), check('ck_loud', 'pass')])).toEqual([]);
  });
});

describe('gateOptions', () => {
  it('adds accept-not-run to the final gate while a check that did not run blocks', () => {
    const state = fold([check('ck_loud', 'not_run')]);

    expect(gateOptions(state, 'final', ['approve', 'notes'])).toEqual([
      'approve',
      'notes',
      'accept-not-run',
    ]);
    expect(gateOptions(state, 'final', ['accept-not-run'])).toEqual(['accept-not-run']);
    expect(gateOptions(state, 'version', ['approve'])).toEqual(['approve']);
  });

  it('keeps approve when the final gate is opened with no options and a check did not run', () => {
    const state = fold([check('ck_loud', 'not_run')]);

    expect(gateOptions(state, 'final', [])).toEqual(['approve', 'accept-not-run']);
  });

  it('keeps the final gate options when only failed checks block', () => {
    const state = fold([check('ck_peak', 'fail'), check('ck_loud', 'not_run'), acceptNotRun]);

    expect(gateOptions(state, 'final', ['approve'])).toEqual(['approve']);
  });
});

describe('checkIdFor', () => {
  it('returns the latest check with the same asset, kind and name', () => {
    const state = fold([
      check('ck_a', 'fail', 'as_take'),
      check('ck_peak', 'fail', 'as_other'),
      ev('check', { id: 'ck_b', asset: 'as_take', kind: 'measured', name: 'a', verdict: 'fail' }),
    ]);

    expect(checkIdFor(state, { asset: 'as_take', kind: 'measured', name: 'a' })).toBe('ck_b');
    expect(checkIdFor(state, { asset: 'as_take', kind: 'looked', name: 'a' })).toBeUndefined();
    expect(checkIdFor(state, { asset: 'as_take', kind: 'measured', name: 'peak' })).toBeUndefined();
  });
});

describe('checkDelivery', () => {
  const userStart = (gates: 'checkpoints' | 'autopilot') =>
    ev('run.start', { title: 'T', size: 'standard', budget_usd: 20, gates }, { by: 'user' });

  it('lets the run end when no check blocks', () => {
    expect(checkDelivery(fold([userStart('checkpoints'), check('ck_size', 'pass')]))).toEqual({
      ok: true,
    });
  });

  it('refuses with delivery_blocked, names the checks and the steps that unblock them', () => {
    const decision = checkDelivery(
      fold([
        userStart('checkpoints'),
        ev('asset.add', { asset: 'as_take', slot: 'clip-1' }, { by: 'studio' }),
        check('ck_loud', 'not_run'),
        check('ck_peak', 'fail', 'as_take'),
      ]),
    );

    expect(decision).toEqual({
      ok: false,
      code: 'delivery_blocked',
      message:
        'Checks block delivery, so the run cannot end: loud ck_loud (not_run), peak ck_peak (fail). To unblock: fix what a check found, run it again and record the new result under its id: mycs check record --id ck_loud --asset <id> --kind measured --name loud --verdict pass|fail|not_run; mycs check record --id ck_peak --asset as_take --kind measured --name peak --verdict pass|fail|not_run. Checks on a rejected asset do not block (mycs asset status <asset_id> reject); only checks on a picked asset, a take (--slot), a version or the run do. To deliver without the checks that did not run, open the final gate (mycs gate open final --title <question>) and the user answers accept-not-run (mycs gate resolve final accept-not-run --by user). To quit without delivery, ask the user: only the user stops a run (mycs stop --by user).',
    });
  });

  it('does not block on the checks of a rejected asset', () => {
    const events = [
      userStart('checkpoints'),
      ev('asset.add', { asset: 'as_take', slot: 'clip-1' }, { by: 'studio' }),
      check('ck_peak', 'fail', 'as_take'),
      ev('asset.status', { asset: 'as_take', status: 'rejected' }),
    ];

    expect(checkDelivery(fold(events))).toEqual({ ok: true });
  });

  it('blocks on checks of takes and versions, not of sources or reports', () => {
    const events = [
      userStart('checkpoints'),
      ev('asset.add', { asset: 'as_source' }, { by: 'studio' }),
      ev('asset.add', { asset: 'as_report' }, { by: 'studio' }),
      ev('asset.add', { asset: 'as_take', slot: 'clip-1' }, { by: 'studio' }),
      ev('asset.add', { asset: 'as_render' }, { by: 'studio' }),
      ev('version.add', { deliverable: 'clip-1', version: 1, asset: 'as_render' }),
      ev('asset.add', { asset: 'as_pick' }, { by: 'studio' }),
      ev('asset.status', { asset: 'as_pick', status: 'picked' }),
      ev(
        'asset.add',
        { asset: 'as_reels', deliver: { platform: 'reels', deliverable: 'clip-1' } },
        { by: 'studio' },
      ),
      check('ck_source', 'fail', 'as_source'),
      check('ck_report', 'not_run', 'as_report'),
      check('ck_take', 'fail', 'as_take'),
      check('ck_render', 'fail', 'as_render'),
      check('ck_pick', 'fail', 'as_pick'),
      check('ck_reels', 'fail', 'as_reels'),
    ];

    expect(blockerIds(events)).toEqual(['ck_take', 'ck_render', 'ck_pick', 'ck_reels']);
  });

  it('says to set an auto final gate to ask before the user can accept', () => {
    const decision = checkDelivery(fold([userStart('autopilot'), check('ck_loud', 'not_run')]));

    expect(decision).toMatchObject({
      message: expect.stringContaining(
        'the final gate is auto, so the user sets it to ask first (mycs gates set --gate final --mode ask --by user)',
      ),
    });
  });
});

describe('assetBlockers and checkSourceDelivery', () => {
  // A plain cut: no slot, not picked, so its checks do not block the run.
  const cut = ev('asset.add', { asset: 'as_cut' }, { by: 'studio' });

  it('refuses a rejected source, though its checks no longer block the run', () => {
    const state = fold([
      ev('asset.add', { asset: 'as_take', slot: 'clip-1' }, { by: 'studio' }),
      check('ck_short', 'fail', 'as_take'),
      ev('asset.status', { asset: 'as_take', status: 'rejected' }),
    ]);

    expect(checkDelivery(state, 'deliver')).toEqual({ ok: true });
    expect(checkSourceDelivery(state, 'as_take')).toEqual({
      ok: false,
      code: 'delivery_blocked',
      message:
        'as_take is rejected, and a rejected asset cannot be delivered. Fix what its checks found and make a new take or version, then deliver that.',
    });
  });

  it('refuses a source with a failed check, also one that does not block the run', () => {
    const state = fold([
      cut,
      check('ck_black', 'fail', 'as_cut'),
      check('ck_size', 'pass', 'as_cut'),
    ]);

    expect(checkDelivery(state, 'deliver')).toEqual({ ok: true });
    expect(assetBlockers(state, 'as_cut').map((blocker) => blocker.id)).toEqual(['ck_black']);
    expect(checkSourceDelivery(state, 'as_cut')).toEqual({
      ok: false,
      code: 'delivery_blocked',
      message:
        'Checks on as_cut block its delivery: black ck_black (fail). To unblock: fix what a check found, run it again and record the new result under its id (mycs check record --id ck_black --asset as_cut --kind measured --name black --verdict pass|fail|not_run), or make a new take or version and deliver that. A rejected asset cannot be delivered.',
    });
  });

  it('lets a source through once the user accepts its not-run check, and only its own checks count', () => {
    const notRun = [cut, check('ck_loud', 'not_run', 'as_cut'), check('ck_other', 'fail')];

    expect(checkSourceDelivery(fold(notRun), 'as_cut')).toMatchObject({
      ok: false,
      message: expect.stringContaining(
        'the user answers accept-not-run at the final gate (mycs gate resolve final accept-not-run --by user)',
      ),
    });
    expect(assetBlockers(fold([...notRun, acceptNotRun]), 'as_cut')).toEqual([]);
    expect(checkSourceDelivery(fold([...notRun, acceptNotRun]), 'as_cut')).toEqual({ ok: true });
  });
});

describe('checkRedelivery', () => {
  const version = (deliverable: string, number: number, asset: string) =>
    ev('version.add', { deliverable, version: number, asset });
  // The poster went out as the JPEG of v1; v2 and a leaflet came after it.
  const run = (...more: ReturnType<typeof ev>[]) =>
    fold([
      ev(
        'run.start',
        { title: 'Lantern fair', size: 'quick', gates: 'checkpoints', budget_usd: 0 },
        { by: 'user' },
      ),
      version('poster', 1, 'as_poster1'),
      ev('asset.add', {
        asset: 'as_out',
        deliver: { platform: 'images', deliverable: 'poster' },
      }),
      version('poster', 2, 'as_poster2'),
      version('leaflet', 1, 'as_leaflet1'),
      ...more,
    ]);
  const parents: Record<string, string[]> = {
    as_out: ['as_jpeg1'],
    as_jpeg1: ['as_poster1'],
    as_crop2: ['as_poster2'],
    as_jpeg2: ['as_crop2'],
    as_sheet: ['as_poster2', 'as_leaflet1'],
  };
  const replace = (state: ReturnType<typeof run>, source: string) =>
    checkRedelivery(state, {
      target: 'deliver/images/poster.jpg',
      earlier: state.deliveries[0],
      source,
      parentsOf: (asset) => parents[asset] ?? [],
    });

  it('lets a file made from the next version through the takes between them take the place', () => {
    expect(replace(run(), 'as_jpeg2')).toEqual({ ok: true });
  });

  it('refuses a file made from several works, which is a work of its own', () => {
    expect(replace(run(), 'as_sheet')).toMatchObject({
      code: 'already_delivered',
      message: expect.stringContaining('as_sheet is no version of a deliverable') as string,
    });
  });

  it('refuses a file made from a rejected version', () => {
    const state = run(ev('asset.status', { asset: 'as_poster2', status: 'rejected' }));
    expect(replace(state, 'as_jpeg2')).toMatchObject({
      code: 'already_delivered',
      message: expect.stringContaining(
        'poster v2, which as_jpeg2 was made from, is rejected',
      ) as string,
    });
  });
});

describe('checkFinalGate binds the pass to what the user saw', () => {
  const start = ev(
    'run.start',
    { title: 'T', size: 'quick', budget_usd: 5, gates: 'checkpoints' },
    { by: 'user' },
  );
  const seen = [
    start,
    ev('asset.add', { asset: 'as_source' }, { by: 'studio' }),
    ev('asset.add', { asset: 'as_take', slot: 'clip-1' }, { by: 'studio' }),
    ev('asset.add', { asset: 'as_v1' }, { by: 'studio' }),
    ev('version.add', { deliverable: 'clip-1', version: 1, asset: 'as_v1' }),
  ];
  const openFinal = ev('gate.open', { gate: 'final', title: 'Deliver clip-1?', options: [] });
  const approve = ev('gate.resolve', { gate: 'final', answer: 'approve' }, { by: 'user' });
  const pickSource = ev('asset.status', { asset: 'as_source', status: 'picked' });
  const passed = [...seen, openFinal, approve];
  const STALE_UNBLOCK =
    'To unblock: open the final gate again so the user sees the run as it is now (mycs gate open final --title <question>), wait for the user (mycs wait, or relay their answer: mycs gate resolve final approve --by user), then run the delivery (deliver.platform or deliver.file) again.';

  it('lets the delivery go when nothing the user saw changed', () => {
    const state = fold([
      ...passed,
      // A delivered file and its own checks are the delivery itself, not a change.
      ev(
        'asset.add',
        { asset: 'as_reels', deliver: { platform: 'reels', deliverable: 'clip-1' } },
        { by: 'studio' },
      ),
      check('ck_reels', 'pass', 'as_reels'),
    ]);

    expect(checkFinalGate(state, 'deliver', { ships: 'as_v1' })).toEqual({ ok: true });
    expect(checkFinalGate(state, 'end')).toEqual({ ok: true });
  });

  it.each(['reject', 'notes'])(
    'refuses with final_missing on a free run after the user answered %s',
    (answer) => {
      const state = fold([
        ...seen,
        ev('budget.set', { usd: 0 }, { by: 'user' }),
        openFinal,
        ev('gate.resolve', { gate: 'final', answer }, { by: 'user' }),
      ]);

      for (const step of ['deliver', 'end'] as const) {
        expect(checkFinalGate(state, step, { ships: 'as_v1' })).toMatchObject({
          ok: false,
          code: 'final_missing',
        });
      }
    },
  );

  it('refuses with final_stale after a new version the user never saw', () => {
    const state = fold([
      ...passed,
      ev('asset.add', { asset: 'as_v2' }, { by: 'studio' }),
      ev('version.add', { deliverable: 'clip-1', version: 2, asset: 'as_v2' }),
      // The checks of the new version are part of that change, so the message names it once.
      check('ck_v2size', 'pass', 'as_v2'),
    ]);

    expect(checkFinalGate(state, 'deliver', { ships: 'as_v2' })).toEqual({
      ok: false,
      code: 'final_stale',
      message: `The user passed the final gate, but the run changed after that answer: clip-1 v2 (as_v2) was added. The user has not seen it, so no file can be delivered. ${STALE_UNBLOCK}`,
    });
    expect(checkFinalGate(state, 'end')).toMatchObject({
      ok: false,
      code: 'final_stale',
      message: expect.stringContaining('so the run cannot end.'),
    });
  });

  it('refuses with final_stale after a new take in a slot or a newly picked asset', () => {
    const take = fold([
      ...passed,
      ev('asset.add', { asset: 'as_take2', slot: 'clip-1' }, { by: 'studio' }),
    ]);
    const pick = fold([...passed, ev('asset.status', { asset: 'as_source', status: 'picked' })]);

    expect(checkFinalGate(take, 'end')).toMatchObject({
      code: 'final_stale',
      message: expect.stringContaining('a new take in clip-1 (as_take2) was added'),
    });
    expect(checkFinalGate(pick, 'end')).toMatchObject({
      code: 'final_stale',
      message: expect.stringContaining('as_source was picked'),
    });
  });

  it('refuses with final_stale a file to deliver that was not in the run at the pass', () => {
    const state = fold([...passed, ev('asset.add', { asset: 'as_new' }, { by: 'studio' })]);

    expect(checkFinalGate(state, 'deliver', { ships: 'as_new' })).toMatchObject({
      ok: false,
      code: 'final_stale',
      message: expect.stringContaining(
        'the run changed after that answer: as_new, the file to deliver, was added. The user has not seen it',
      ),
    });
  });

  it('refuses with final_stale a file that was only in the run at the pass, not a version, take or pick', () => {
    const state = fold(passed);

    expect(checkFinalGate(state, 'deliver', { ships: 'as_source' })).toMatchObject({
      ok: false,
      code: 'final_stale',
      message: expect.stringContaining(
        'as_source, the file to deliver, was not a version, take or pick when the user passed the final gate',
      ),
    });
    expect(checkFinalGate(state, 'deliver', { ships: 'as_take' })).toEqual({ ok: true });
    expect(
      checkFinalGate(fold([...seen, pickSource, openFinal, approve]), 'deliver', {
        ships: 'as_source',
      }),
    ).toEqual({ ok: true });
  });

  it('refuses with final_stale a delivery that reads an input added after the pass', () => {
    const state = fold([...passed, ev('asset.add', { asset: 'as_text' }, { by: 'studio' })]);

    expect(checkFinalGate(state, 'deliver', { ships: 'as_v1', inputs: ['as_text'] })).toMatchObject(
      {
        ok: false,
        code: 'final_stale',
        message: expect.stringContaining(
          'the run changed after that answer: as_text, an input of the delivery, was added.',
        ),
      },
    );
    // Subtitles with no video: the transcript is the only input.
    expect(checkFinalGate(state, 'deliver', { inputs: ['as_text'] })).toMatchObject({
      code: 'final_stale',
    });
    expect(
      checkFinalGate(fold(passed), 'deliver', { ships: 'as_v1', inputs: ['as_source'] }),
    ).toEqual({ ok: true });
  });

  it('lets the delivery go again once the user passes the final gate on the changed run', () => {
    const state = fold([
      ...passed,
      ev('asset.add', { asset: 'as_v2' }, { by: 'studio' }),
      ev('version.add', { deliverable: 'clip-1', version: 2, asset: 'as_v2' }),
      ev('gate.open', { gate: 'final', title: 'Deliver clip-1 v2?', options: [] }),
      ev('gate.resolve', { gate: 'final', answer: 'approve' }, { by: 'user' }),
    ]);

    expect(checkFinalGate(state, 'deliver', { ships: 'as_v2' })).toEqual({ ok: true });
  });

  it('binds nothing when the final gate is auto: the user approved nothing', () => {
    const state = fold([
      { ...start, data: { ...start.data, gates: 'autopilot' as const } },
      ev('asset.add', { asset: 'as_v2' }, { by: 'studio' }),
      ev('version.add', { deliverable: 'clip-1', version: 1, asset: 'as_v2' }),
    ]);

    expect(checkFinalGate(state, 'deliver', { ships: 'as_v2' })).toEqual({ ok: true });
  });

  it('refuses with final_stale when a check verdict on what ships changes after the pass', () => {
    const notRun = check('ck_review', 'not_run', 'as_v1');
    const state = fold([
      ...seen,
      notRun,
      openFinal,
      approve,
      // The agent records the review again, now as a pass, after the user's answer.
      { ...check('ck_review', 'pass', 'as_v1') },
    ]);

    expect(checkFinalGate(state, 'deliver', { ships: 'as_v1' })).toMatchObject({
      ok: false,
      code: 'final_stale',
      message: expect.stringContaining(
        'the run changed after that answer: check review ck_review on as_v1 went from not_run to pass.',
      ),
    });
  });

  it('refuses with final_stale a new check on what ships, and keeps a check run again with the same verdict', () => {
    const before = [...seen, check('ck_size', 'pass', 'as_v1'), openFinal, approve];
    const same = fold([...before, check('ck_size', 'pass', 'as_v1')]);
    const added = fold([...before, check('ck_loud', 'pass', 'as_v1')]);
    const onSource = fold([...before, check('ck_probe', 'fail', 'as_source')]);

    expect(checkFinalGate(same, 'end')).toEqual({ ok: true });
    expect(checkFinalGate(added, 'end')).toMatchObject({
      code: 'final_stale',
      message: expect.stringContaining('check loud ck_loud on as_v1 was recorded (pass)'),
    });
    // A check on an asset that does not ship is information only (see liveChecks).
    expect(checkFinalGate(onSource, 'end')).toEqual({ ok: true });
  });

  it('lists what changed since the pass, and nothing before a change', () => {
    const state = fold([
      ...passed,
      ev('asset.add', { asset: 'as_v2' }, { by: 'studio' }),
      ev('version.add', { deliverable: 'clip-1', version: 2, asset: 'as_v2' }),
    ]);

    expect(finalPassChanges(fold(passed))).toEqual([]);
    expect(finalPassChanges(state)).toEqual(['clip-1 v2 (as_v2) was added']);
  });
});
