import { act } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AssetRecord, type Stage, fold } from '../../../src/core/pure.js';
import { defaultMode } from '../model/run-view.js';
import { LogBuilder } from '../model/run-fixture.js';
import { setLeftOut } from '../data/mode.js';
import type { CentreProps, Selection } from '../shell/centre-slot.js';
import { SelectionDetails } from './Details.js';
import { Centre } from './index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

/*
 * The gate cards ask the server for their files when they mount. No server runs here, so each
 * test answers with an empty file unless it stubs `fetch` itself, and every root unmounts after
 * its test: a late answer then reaches no live component, so React schedules no work after the
 * test environment is gone.
 */
beforeEach(() => {
  vi.stubGlobal('fetch', async () => new Response(''));
});

afterEach(() => {
  act(() => {
    for (const root of roots.splice(0)) root.unmount();
  });
  vi.unstubAllGlobals();
});

// A detached host: happy-dom loads no frame page for a node outside the document.
function render(node: React.ReactNode): HTMLElement {
  const host = document.createElement('div');
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(node));
  return host;
}

const asset = (id: string, path: string, more: Partial<AssetRecord> = {}): AssetRecord => ({
  v: 1,
  id,
  path,
  type: 'video',
  hash: `sha256:${'0'.repeat(64)}`,
  parents: [],
  made: { tool: 'video.cut', deterministic: true },
  cost_usd: 0,
  rights: { source: null, licence: 'public-domain', ai_made: false, people: [] },
  ...more,
});

const ASSETS = [
  asset('as_src', 'assets/source/talk.mp4', { made: { tool: 'import', deterministic: true } }),
  asset('as_a', 'assets/video/as_a.mp4', {
    parents: ['as_src'],
    made: {
      tool: 'video.cut',
      settings: {
        crop_x: 0.4,
        spec: { size: 'youtube.thumbnail', box: { w: 1280, h: 720 } },
        marks: [0.2, 0.5],
      },
      deterministic: true,
    },
  }),
  asset('as_b', 'assets/video/as_b.mp4', { parents: ['as_src'] }),
  asset('as_p', 'assets/image/as_p.png', { type: 'image', parents: ['as_a'] }),
];

/*
 * A clips run: a brief at W0, concepts and an open gate at W1, after the pick a storyboard, a
 * card and an html block at W2, two takes in slot c1 at W3 with checks, one version at W6.
 */
function clipsRun(pick = true) {
  const log = new LogBuilder()
    .add('run.start', 'user', {
      title: 'Talk clips',
      size: 'standard',
      budget_usd: 5,
      gates: 'checkpoints',
    })
    .add('stage.enter', 'agent', { stage: 'W0' })
    .add('doc.put', 'agent', {
      block: 'brief',
      id: 'brief',
      body: { goal: 'Three clips from a talk', questions: [{ text: 'Captions?', answer: 'yes' }] },
    })
    .add('stage.enter', 'agent', { stage: 'W1' })
    .add('say', 'agent', { text: 'Two ways to cut the talk.' })
    .add('doc.put', 'agent', {
      block: 'concepts',
      id: 'concepts',
      body: {
        concepts: [
          { id: 'quotes', title: 'Best quotes', pitch: 'The three lines that land.' },
          { id: 'story', title: 'Story arc', pitch: 'Setup, turn, payoff.', cost_usd: 0 },
        ],
      },
    })
    .add('gate.open', 'agent', {
      gate: 'concept-and-budget',
      title: 'Pick a concept',
      options: ['quotes', 'story'],
    });
  if (!pick) return log.events;
  return log
    .add('gate.resolve', 'user', { gate: 'concept-and-budget', answer: 'story' })
    .add('stage.enter', 'agent', { stage: 'W2' })
    .add('doc.put', 'agent', {
      block: 'storyboard',
      id: 'plan',
      title: 'Clips plan',
      body: {
        rows: [
          { id: 'c1', title: 'The setup', in_s: 12, out_s: 41.5, hook: 'A question', why: 'Opens' },
          { id: 'c2', title: 'The turn', in_s: 75, out_s: 98, hook: 'A twist', why: 'Peak' },
        ],
      },
    })
    .add('say', 'agent', { text: 'Notes on the plan follow.', why: 'You asked for them' })
    .add('doc.put', 'agent', {
      block: 'card',
      id: 'notes',
      body: '| Clip | Words |\n| --- | --- |\n| c1 | 80 |\n\n<script>alert(1)</script>',
    })
    .add('doc.put', 'agent', { block: 'html', id: 'timeline', body: '<p>hi</p>' })
    .add('doc.put', 'agent', { block: 'concepts', id: 'bad', body: { concepts: [] } })
    .add('doc.put', 'agent', { block: 'script', id: 'vo', body: { lines: ['Hello'] } })
    .add('doc.put', 'agent', { block: 'card', id: 'notes', title: 'Notes v2', body: '**Two**' })
    .add('stage.enter', 'agent', { stage: 'W3' })
    .add('asset.add', 'studio', { asset: 'as_a', slot: 'c1' })
    .add('asset.add', 'studio', { asset: 'as_b', slot: 'c1' })
    .add('asset.status', 'agent', { asset: 'as_b', status: 'rejected' })
    .add('check', 'studio', {
      id: 'ck_len',
      asset: 'as_a',
      kind: 'measured',
      name: 'duration',
      value: 29.5,
      verdict: 'pass',
    })
    .add('check', 'studio', {
      id: 'ck_rev',
      asset: 'as_a',
      kind: 'reviewed',
      name: 'review',
      verdict: 'not_run',
    })
    .add('stage.enter', 'agent', { stage: 'W6' })
    .add('version.add', 'studio', { deliverable: 'shorts-c1', version: 1, asset: 'as_a' }).events;
}

function centre(stage: Stage, over: Partial<CentreProps> = {}): HTMLElement {
  const events = over.events ?? clipsRun();
  const props: CentreProps = {
    state: fold(events),
    events,
    assets: ASSETS,
    stage,
    mode: defaultMode(stage),
    layout: null,
    replaying: false,
    selection: null,
    select: () => {},
    safeZones: false,
    toggleSafeZones: () => {},
    stageOnly: false,
    toggleStageOnly: () => {},
    openStage: () => {},
    answer: async () => true,
    answering: { pending: false, message: null, retry: null },
    ...over,
  };
  return render(<Centre {...props} />);
}

const block = (page: HTMLElement, id: string) =>
  page.querySelector<HTMLElement>(`[data-testid="block-${id}"]`)!;

describe('document mode', () => {
  it('shows the brief with the answers to its questions', () => {
    const text = block(centre('W0'), 'brief').textContent;
    expect(text).toContain('Three clips from a talk');
    expect(text).toContain('Captions?');
    expect(text).toContain('yes');
  });

  it('shows concept cards and the open gate in place; the pick shows once the user answers', () => {
    const waiting = centre('W1', { events: clipsRun(false) });
    expect(waiting.querySelectorAll('.card')).toHaveLength(2);
    expect(waiting.querySelector('.card.on')).toBeNull();
    expect(waiting.querySelector('.say')?.textContent).toBe('Two ways to cut the talk.');
    expect(waiting.querySelector('[data-testid="gate-decision"]')?.textContent).toContain(
      'Pick a concept',
    );
    const picked = centre('W1');
    expect(picked.querySelector('.card.on')?.textContent).toContain('Story arc');
    expect(picked.querySelector('.card.on .chip')?.textContent).toBe('picked');
  });

  it('shows the clips plan as one row per clip with its times, hook and why', () => {
    const rows = [...block(centre('W2'), 'plan').querySelectorAll('.shots > div')];
    expect(rows.map((row) => row.textContent)).toEqual([
      '1The setupA questionOpens0:12.0–0:41.5 · 29.5 s',
      '2The turnA twistPeak1:15.0–1:38.0 · 23.0 s',
    ]);
  });

  it('shows a plan of parts with no times under the word of the workflow, each with its file', () => {
    const run = new LogBuilder()
      .add('run.start', 'user', {
        title: 'Harbour film',
        size: 'quick',
        budget_usd: 0,
        gates: 'checkpoints',
        part_name: { one: 'scene', many: 'scenes' },
      })
      .add('stage.enter', 'agent', { stage: 'W2' })
      .add('doc.put', 'agent', {
        block: 'storyboard',
        id: 'plan',
        body: {
          rows: [
            { id: 'quay', title: 'The quay', deliverable: 'film' },
            { id: 'end', title: 'The end card' },
          ],
          deliverables: [{ id: 'film', title: 'The last ferry', length_s: 24 }],
        },
      });
    const plan = block(centre('W2', { events: run.events }), 'plan');
    expect(plan.textContent).toMatch(/2 scenes(?! ·)/);
    expect([...plan.querySelectorAll('.shots > div')].map((row) => row.textContent)).toEqual([
      '1The quayThe last ferry',
      '2The end card',
    ]);
  });

  it('keeps say lines between the blocks in the order the run wrote them', () => {
    const page = centre('W2');
    const order = [...page.querySelectorAll('.doc > .say, .doc > .block')].map(
      (node) => node.getAttribute('data-testid') ?? node.textContent,
    );
    expect(order).toEqual([
      'block-plan',
      'Notes on the plan follow. · You asked for them',
      'block-notes',
      'block-timeline',
      'block-bad',
      'block-vo',
    ]);
  });

  it('renders card Markdown with tables, the latest version, and raw HTML as text', () => {
    const before = centre('W2', { events: clipsRun().slice(0, 14) });
    const card = block(before, 'notes');
    expect(card.querySelector('table td')?.textContent).toBe('c1');
    expect(card.querySelector('script')).toBeNull();
    expect(card.textContent).toContain('<script>alert(1)</script>');
    expect(block(centre('W2'), 'notes').querySelector('strong')?.textContent).toBe('Two');
  });

  it('shows an html block in a sandboxed frame that cannot reach the page origin', () => {
    const frame = block(centre('W2'), 'timeline').querySelector('iframe')!;
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('src')).toBe('/frame/r1/timeline');
  });

  it('shows a malformed body and a block with no view as plain cards with the raw JSON', () => {
    const page = centre('W2');
    const bad = block(page, 'bad');
    expect(bad.querySelector('.plain')?.textContent).toContain('does not fit a concepts block');
    expect(bad.querySelector('details pre')?.textContent).toBe('{\n  "concepts": []\n}');
    const unknown = block(page, 'vo');
    expect(unknown.querySelector('.plain')?.textContent).toContain('no view for "script" blocks');
    expect(unknown.querySelector('details pre')?.textContent).toContain('"Hello"');
  });

  it('lists each deliverable with its checks and blockers at W6', () => {
    const table = centre('W6').querySelector('[data-testid="delivery"]')!;
    expect(table.querySelector('tbody td')?.textContent).toBe('shorts-c1 v1');
    expect([...table.querySelectorAll('tbody .chip')].map((chip) => chip.textContent)).toEqual([
      'duration · pass',
      'review · not run',
    ]);
    expect(table.querySelector('tbody td:last-child')?.textContent).toBe('review');
    expect(table.querySelector('[data-testid="blockers"]')?.textContent).toContain(
      'Blocks delivery: review on shorts-c1 v1 (not run).',
    );
    expect(table.textContent).toContain('Nothing is delivered to a platform yet.');
  });

  it('shows a superseded delivered file as superseded, struck through at its moved path', () => {
    const moved = 'deliver/superseded/shorts-c1.as_d1.mp4';
    const run = clipsRun();
    const deliveries = new LogBuilder()
      .add('asset.add', 'studio', {
        asset: 'as_d1',
        deliver: { platform: 'shorts', deliverable: 'shorts-c1' },
      })
      .add('asset.add', 'studio', {
        asset: 'as_d2',
        deliver: { platform: 'shorts', deliverable: 'shorts-c1' },
        supersedes: { asset: 'as_d1', path: moved },
      })
      // Event ids after the run's own, so every id in the log stays unique.
      .events.map((event, index) => ({
        ...event,
        id: `ev_${String(run.length + index + 1).padStart(26, '0')}`,
      }));
    const events = [...run, ...deliveries];
    const assets = [
      ...ASSETS,
      asset('as_d1', 'assets/deliver.platform/as_d1.mp4'),
      asset('as_d2', 'assets/deliver.platform/as_d2.mp4'),
    ];

    const rows = [
      ...centre('W6', { events, assets }).querySelectorAll<HTMLElement>(
        '[data-testid="delivered"] tbody tr',
      ),
    ];

    expect(
      rows.map((row) => [
        row.querySelector('.path')?.textContent,
        row.dataset['superseded'] ?? null,
        row.querySelector('[data-testid="superseded"]')?.textContent ?? null,
        row.querySelectorAll('.path s').length > 0,
      ]),
    ).toEqual([
      [moved, 'true', ' · superseded, not delivered', true],
      ['deliver/shorts/shorts-c1.mp4', null, null, false],
    ]);
  });

  it('says a stage is not reached yet', () => {
    const page = centre('W4', { events: clipsRun(false) });
    expect(page.querySelector('[data-testid="centre-empty"]')?.textContent).toContain(
      'Not reached yet',
    );
  });
});

describe('media mode', () => {
  it('shows one column per slot with 9:16 video takes, their status and check chips', () => {
    const page = centre('W3', { safeZones: true });
    expect([...page.querySelectorAll('.col > .lbl')].map((n) => n.textContent)).toEqual(['c1']);
    const a = page.querySelector('[data-testid="take-as_a"]')!;
    const video = a.querySelector('video')!;
    // The tile opens on the middle of the 29.5 s take; the contact sheet is no poster.
    expect(video.getAttribute('src')).toBe('/media/assets/video/as_a.mp4#t=14.75');
    expect(video.getAttribute('preload')).toBe('metadata');
    expect(video.hasAttribute('poster')).toBe(false);
    expect(a.querySelector('.safe')).not.toBeNull();
    // A take with no measured length opens on its first frame.
    expect(page.querySelector('[data-testid="take-as_b"] video')?.getAttribute('src')).toBe(
      '/media/assets/video/as_b.mp4',
    );
    expect([...a.querySelectorAll('.cks .chip')].map((chip) => chip.textContent)).toEqual([
      'duration · pass',
      'review · not run',
    ]);
    const b = page.querySelector('[data-testid="take-as_b"]')!;
    expect(b.querySelector('.cap .chip')?.textContent).toBe('rejected');
    expect(b.querySelector('.cks')).toBeNull();
  });

  it('hides the safe zones when they are off, and selects a take on click', () => {
    let picked: Selection | null = null;
    const page = centre('W3', { select: (next) => (picked = next) });
    expect(page.querySelector('.safe')).toBeNull();
    act(() => page.querySelector<HTMLElement>('[data-testid="take-as_b"] .tile')!.click());
    expect(picked).toEqual({ kind: 'asset', asset: 'as_b' });
  });

  it('shows the takes of the whole run in a later stage, and of the stage only on request', () => {
    const later = centre('W4', { mode: 'media' });
    expect([...later.querySelectorAll('.col > .lbl')].map((n) => n.textContent)).toEqual(['c1']);
    expect(later.querySelector('.mbar')?.textContent).toContain('1 slot · 2 takes · whole run');
    const only = centre('W4', { mode: 'media', stageOnly: true });
    expect(only.querySelector('.col')).toBeNull();
    expect(only.textContent).toContain('No takes were made in this stage.');
    expect(centre('W2', { mode: 'media', stageOnly: true }).textContent).toContain(
      'This stage has no media',
    );
  });

  it('says when the run has no takes yet', () => {
    const events = clipsRun(false);
    expect(centre('W0', { events, mode: 'media' }).textContent).toContain(
      'This stage has no media',
    );
    expect(centre('W4', { events, mode: 'media' }).textContent).toContain('Not reached yet');
  });
});

describe('selection details', () => {
  const events = clipsRun();
  const details = (selection: Selection) =>
    render(
      <SelectionDetails
        selection={selection}
        state={fold(events)}
        events={events}
        assets={ASSETS}
      />,
    );

  it('shows a take with its checks, settings and what it was made from', () => {
    const page = details({ kind: 'asset', asset: 'as_a' });
    const text = page.textContent;
    // A setting key reads as words, and a nested setting folds into labelled rows, never JSON.
    const rows = [...page.querySelectorAll('[data-testid="selected-take"] dt')].map(
      (term) => `${term.textContent} = ${term.nextElementSibling?.textContent}`,
    );
    expect(rows).toEqual(
      expect.arrayContaining([
        'Crop x = 0.4',
        'Spec · size = youtube.thumbnail',
        'Spec · box · w = 1280',
        'Spec · box · h = 720',
        'Marks = 0.2, 0.5',
      ]),
    );
    expect(text).not.toContain('{');
    expect(text).toContain('Slotc1');
    expect([...page.querySelectorAll('.lin div')].map((n) => n.textContent)).toEqual([
      'import · assets/source/talk.mp4',
      'video.cut · assets/video/as_a.mp4',
    ]);
    expect([...page.querySelectorAll('.ck')].map((n) => n.textContent)).toEqual([
      'duration 29.5pass',
      'reviewnot run',
    ]);
    // The contact sheet made from the take shows here, not as the tile poster.
    expect(page.querySelector('[data-testid="contact-sheet"] img')?.getAttribute('src')).toBe(
      '/media/assets/image/as_p.png',
    );
    expect(details({ kind: 'asset', asset: 'as_b' }).querySelector('.sheet')).toBeNull();
  });

  it('shows the provider, model, settled cost with its basis, and the reservation of a paid take', () => {
    const paid = new LogBuilder()
      .add('run.start', 'user', { title: 'T', size: 'standard', budget_usd: 2, gates: 'steer' })
      .add('spend.reserve', 'studio', {
        call: 'sp_1',
        provider: 'replicate',
        model: 'wavespeedai/wan-2.1-i2v-480p',
        usd: 0.545625,
      })
      .add('spend.settle', 'studio', { call: 'sp_1', usd: 0.45, basis: 'cost_model' }).events;
    const take = asset('as_v', 'assets/video/as_v.mp4', {
      made: {
        tool: 'video.generate',
        provider: 'replicate',
        model: 'wavespeedai/wan-2.1-i2v-480p',
        deterministic: false,
        call: 'sp_1',
      },
      cost_usd: 0.45,
    });
    const page = render(
      <SelectionDetails
        selection={{ kind: 'asset', asset: 'as_v' }}
        state={fold(paid)}
        events={paid}
        assets={[take]}
      />,
    );

    const text = page.textContent;
    expect(text).toContain('Providerreplicate');
    expect(text).toContain('Modelwavespeedai/wan-2.1-i2v-480p');
    expect(text).toContain('Cost$0.45 · cost model');
    expect(text).toContain('Reserved$0.5456');
  });

  it('marks a source that a snapshot leaves out, in place of its file', () => {
    setLeftOut(['as_src']);
    try {
      const rows = [...details({ kind: 'asset', asset: 'as_a' }).querySelectorAll('.lin div')];
      expect(rows.map((n) => n.textContent)).toEqual([
        'import · assets/source/talk.mp4 · Not in this snapshot',
        'video.cut · assets/video/as_a.mp4',
      ]);
    } finally {
      setLeftOut([]);
    }
  });

  it('shows the versions of a block', () => {
    const rows = [...details({ kind: 'block', block: 'notes' }).querySelectorAll('.lin div')];
    expect(rows).toHaveLength(2);
    expect(rows[1]?.textContent).toMatch(/^v2 · \d\d:\d\d · agent · Notes v2$/);
  });
});

const PLAN_ROWS = [
  { id: 'c1', title: 'The setup', in_s: 12, out_s: 41.5, hook: 'A question', why: 'Opens' },
  { id: 'c2', title: 'The turn', in_s: 75, out_s: 98, hook: 'A twist', why: 'Peak' },
];

/*
 * A clips run that waits at the final gate in Review rounds (W5): the plan approved at W2 and
 * changed at W3 (c2 starts later), one take in c1 made at W3, its version, and a reviewer check
 * that did not run. `upTo` cuts the log after that many events.
 */
function finalRun(upTo?: number, subtitles = false) {
  const log = new LogBuilder()
    .add('run.start', 'user', {
      title: 'Talk clips',
      size: 'standard',
      budget_usd: 5,
      gates: 'checkpoints',
    })
    .add('stage.enter', 'agent', { stage: 'W2' })
    .add('doc.put', 'agent', {
      block: 'storyboard',
      id: 'plan',
      title: 'Clips plan',
      body: { rows: PLAN_ROWS },
    })
    .add('gate.open', 'agent', { gate: 'storyboard', title: 'Cut these 2 clips?', options: [] })
    .add('gate.resolve', 'user', { gate: 'storyboard', answer: 'approve' })
    .add('stage.enter', 'agent', { stage: 'W3' })
    .add('asset.add', 'studio', { asset: 'as_a', slot: 'c1' })
    .add('check', 'studio', {
      id: 'ck_len',
      asset: 'as_a',
      kind: 'measured',
      name: 'duration',
      value: 29.5,
      verdict: 'pass',
    })
    .add('doc.put', 'agent', {
      block: 'storyboard',
      id: 'plan',
      title: 'Clips plan',
      body: { rows: [PLAN_ROWS[0], { ...PLAN_ROWS[1], in_s: 80 }] },
    })
    .add('version.add', 'studio', { deliverable: 'clip-1', version: 1, asset: 'as_a' });
  // The subtitles of the clip, made before the gate as a version of their own.
  if (subtitles) {
    log
      .add('asset.add', 'studio', { asset: 'as_s' })
      .add('version.add', 'studio', { deliverable: 'clip-1-subtitles', version: 1, asset: 'as_s' });
  }
  const events = log
    .add('stage.enter', 'agent', { stage: 'W5' })
    .add('check', 'agent', {
      id: 'ck_rev',
      asset: 'as_a',
      kind: 'reviewed',
      name: 'reviewer',
      verdict: 'not_run',
      evidence: 'No reviewer is set up',
    })
    .add('gate.open', 'agent', {
      gate: 'final',
      title: 'Deliver these clips?',
      options: ['approve', 'accept-not-run'],
    }).events;
  return upTo === undefined ? events : events.slice(0, upTo);
}

describe('a gate that waits in the centre', () => {
  it('shows each deliverable at the final gate with its video, checks and blockers, above the takes', () => {
    const page = centre('W5', { events: finalRun() });
    const decision = page.querySelector('[data-testid="gate-decision"]')!;
    expect(decision.querySelector('.q')?.textContent).toContain('Deliver these clips?');
    const card = decision.querySelector('[data-testid="deliverable-clip-1"]')!;
    const video = card.querySelector('video')!;
    // It opens on a frame from the middle of the version, not on a contact sheet poster.
    expect(video.getAttribute('src')).toBe('/media/assets/video/as_a.mp4#t=14.75');
    expect(video.hasAttribute('poster')).toBe(false);
    expect(card.querySelector('.row')?.textContent).toBe('clip-1v1 · 29.5 s');
    expect([...card.querySelectorAll('.chip')].map((chip) => chip.textContent)).toEqual([
      'duration · pass',
      'reviewer · not run',
    ]);
    expect(card.querySelector('.vblocks')?.textContent).toBe(
      'reviewer did not run (No reviewer is set up): “Accept missing checks” ships it without this check.',
    );
    // The takes production made still show under the gate.
    expect([...page.querySelectorAll('.col > .lbl')].map((n) => n.textContent)).toEqual(['c1']);
  });

  it('shows the text of a subtitles version at the final gate, the file that ships', async () => {
    const srt = '1\n00:00:00,200 --> 00:00:01,400\nHere is the test card.\n';
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      return new Response(srt, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    });
    const events = finalRun(undefined, true);
    const subtitles = asset('as_s', 'assets/subtitles.make/as_s.srt', {
      type: 'text',
      made: { tool: 'subtitles.make', deterministic: true },
    });

    const page = centre('W5', { events, assets: [...ASSETS, subtitles] });
    await act(async () => {
      await Promise.resolve();
    });

    const card = page.querySelector('[data-testid="deliverable-clip-1-subtitles"]')!;
    expect(asked).toContain('/media/assets/subtitles.make/as_s.srt');
    expect(card.querySelector('pre')?.textContent).toBe(srt);
  });

  it('says at the final gate that a file changed on disk, in place of the file the page cannot show', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json(
        { error: 'the file of as_a changed on disk', hint: 'put it back', code: 'asset_changed' },
        { status: 409 },
      ),
    );
    const page = centre('W5', { events: finalRun() });
    await act(async () => {
      await Promise.resolve();
    });

    const card = page.querySelector('[data-testid="deliverable-clip-1"]')!;
    expect(card.querySelector('video')).toBeNull();
    expect(card.querySelector('[data-testid="file-changed"]')?.textContent).toBe(
      'This file changed on disk after the run recorded it, so the page cannot show it and it is not what would ship. Do not approve: ask the agent to put the recorded file back.',
    );
  });

  // The reviewer did not run, so approve alone keeps delivery blocked: accepting it comes first.
  it('answers the gate in place with the gate bar answers', async () => {
    const sent: string[][] = [];
    const page = centre('W5', {
      events: finalRun(),
      answer: async (...args) => {
        sent.push(args.filter((arg) => arg !== undefined));
        return true;
      },
    });
    const buttons = [...page.querySelectorAll('[data-testid="gate-decision"] .answers button')];
    expect(buttons.map((button) => button.textContent)).toEqual([
      'Accept missing checks',
      'Approve',
      'Notes',
      'Reject',
    ]);
    expect(buttons[0]?.className).toBe('btn primary');
    expect(
      page.querySelector('[data-testid="gate-decision"] [data-testid="gate-advice"]')?.textContent,
    ).toBe(
      '1 check did not run: approve alone keeps delivery blocked; “Accept missing checks” lets it ship.',
    );
    await act(async () => (buttons[0] as HTMLElement).click());
    expect(sent).toEqual([['final', 'accept-not-run']]);
  });

  it('turns the answers off while the page replays the run', () => {
    const page = centre('W5', { events: finalRun(), replaying: true });
    const decision = page.querySelector('[data-testid="gate-decision"]')!;
    const answers = [...decision.querySelectorAll('.answers button')] as HTMLButtonElement[];
    expect(answers).toHaveLength(4);
    expect(answers.every((button) => button.disabled)).toBe(true);
    expect(decision.textContent).toContain('Answers are off while you replay the run.');
  });

  it('names a plan changed after the user approved it, with a link to its stage', () => {
    let opened: string | null = null;
    const page = centre('W5', { events: finalRun(), openStage: (stage) => (opened = stage) });
    const note = page.querySelector('[data-testid="approval-changes"]')!;
    expect(note.textContent).toContain('Clips plan changed after your storyboard answer');
    act(() => note.querySelector('button')!.click());
    expect(opened).toBe('W2');
  });

  it('shows the plan at a waiting plan gate once, with the answers under it', () => {
    const page = centre('W2', { events: finalRun(4) });
    expect(page.querySelectorAll('[data-testid="block-plan"]')).toHaveLength(1);
    const decision = page.querySelector('[data-testid="gate-decision"]')!;
    expect(decision.querySelector('[data-testid="block-plan"]')).toBeNull();
    expect([...decision.querySelectorAll('.answers button')].map((b) => b.textContent)).toEqual([
      'Approve',
      'Notes',
      'Reject',
    ]);
    // In media mode the gate still shows the plan it decides.
    const media = centre('W2', { events: finalRun(4), mode: 'media' });
    expect(
      media.querySelector('[data-testid="gate-decision"] [data-testid="block-plan"]'),
    ).not.toBeNull();
  });
});

describe('a final pass that no longer covers the run', () => {
  const passed = () => {
    const log = new LogBuilder();
    log.events.push(...clipsRun());
    return log
      .add('gate.open', 'agent', { gate: 'final', title: 'Ship it?', options: [] })
      .add('gate.resolve', 'user', { gate: 'final', answer: 'accept-not-run' });
  };
  const note = (events: ReturnType<typeof clipsRun>) =>
    centre('W6', { events }).querySelector('[data-testid="final-pass-note"]')?.textContent;

  it('names a file added after the pass, which no delivery can use', () => {
    expect(note(passed().events)).toBeUndefined();
    expect(note(passed().add('asset.add', 'studio', { asset: 'as_text' }).events)).toBe(
      'Added after your pass: as_text. No delivery can use it until you pass the final gate again.',
    );
  });

  it('lists what changed after the pass while the final gate waits again', () => {
    const changed = passed()
      .add('asset.add', 'studio', { asset: 'as_v2' })
      .add('version.add', 'studio', { deliverable: 'shorts-c1', version: 2, asset: 'as_v2' });
    expect(note(changed.events)).toBe(
      'The run changed after your pass: shorts-c1 v2 (as_v2) was added. Nothing ships until you pass the final gate again.',
    );
  });
});

describe('the wrap report', () => {
  it('shows a delivered text file as a page with its name and first lines, not a video frame', async () => {
    const log = Array.from({ length: 12 }, (_, line) => `line ${line + 1}`).join('\n');
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      return new Response(log, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    });
    const rights = asset('as_r', 'assets/deliver.file/as_r.md', {
      type: 'text',
      made: { tool: 'deliver.file', deterministic: true },
    });
    const builder = new LogBuilder();
    builder.events.push(...clipsRun());
    const events = builder.add('stage.enter', 'agent', { stage: 'W7' }).add('asset.add', 'studio', {
      asset: 'as_r',
      deliver: { platform: 'rights', deliverable: 'rights-log' },
    }).events;

    const page = centre('W7', { events, assets: [...ASSETS, rights] });
    await act(async () => {
      await Promise.resolve();
    });

    const files = page.querySelector('[data-testid="wrap-files"]')!;
    expect(files.querySelector('video')).toBeNull();
    const tile = files.querySelector('[data-testid="text-tile"]')!;
    expect(asked).toEqual(['/media/assets/deliver.file/as_r.md']);
    expect(tile.querySelector('svg')).not.toBeNull();
    expect(tile.querySelector('.wtname')?.textContent).toBe('rights-log.md');
    expect(tile.querySelector('pre')?.textContent).toBe(
      'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8',
    );
  });

  it('labels a superseded delivered file and counts it apart from the delivered set', () => {
    const moved = 'deliver/superseded/shorts-c1.as_d1.mp4';
    const builder = new LogBuilder();
    builder.events.push(...clipsRun());
    const events = builder
      .add('stage.enter', 'agent', { stage: 'W7' })
      .add('asset.add', 'studio', {
        asset: 'as_d1',
        deliver: { platform: 'shorts', deliverable: 'shorts-c1' },
      })
      .add('asset.add', 'studio', {
        asset: 'as_d2',
        deliver: { platform: 'shorts', deliverable: 'shorts-c1' },
        supersedes: { asset: 'as_d1', path: moved },
      }).events;
    const assets = [
      ...ASSETS,
      asset('as_d1', 'assets/deliver.platform/as_d1.mp4'),
      asset('as_d2', 'assets/deliver.platform/as_d2.mp4'),
    ];

    const files = centre('W7', { events, assets }).querySelector('[data-testid="wrap-files"]')!;

    expect(files.querySelector('.bh span')?.textContent).toBe('1 file · 1 superseded');
    expect(
      [...files.querySelectorAll<HTMLElement>('.wfile')].map((file) => [
        file.querySelector('.path')?.textContent,
        file.querySelector('.path s') !== null,
        file.querySelector('[data-testid="superseded"]')?.textContent ?? null,
      ]),
    ).toEqual([
      [moved, true, 'superseded, not delivered'],
      ['deliver/shorts/shorts-c1.mp4', false, null],
    ]);
  });
});

describe('an answered gate whose subject changed', () => {
  it('marks the gate and the plan block, with the changed rows before and after', () => {
    const page = centre('W2', { events: finalRun() });
    const gate = page.querySelector('[data-testid="inline-gate"]')!;
    expect([...gate.querySelectorAll('.chip')].map((chip) => chip.textContent)).toEqual([
      expect.stringMatching(/^approved \d\d:\d\d$/),
      'changed after you approved',
    ]);
    expect(gate.textContent).toContain('The agent changed Clips plan after your answer.');
    const plan = block(page, 'plan');
    expect(plan.classList.contains('changed')).toBe(true);
    const rows = [...plan.querySelectorAll('[data-testid="change-plan"] .rd')];
    expect(rows.map((row) => row.textContent)).toEqual([
      'c2 · The turntime1:15.0–1:38.0 · 23.0 s→ 1:20.0–1:38.0 · 18.0 s',
    ]);
  });

  it('shows no mark before the change', () => {
    const page = centre('W2', { events: finalRun(8) });
    expect(page.querySelector('[data-testid="inline-gate"]')?.textContent).not.toContain(
      'changed after you approved',
    );
    expect(page.querySelector('[data-testid="change-plan"]')).toBeNull();
  });
});
