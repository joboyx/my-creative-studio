import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DirSink,
  type Publisher,
  type Sink,
  type SinkBody,
  appendAsset,
  appendEvent,
  buildRunJson,
  finalPassChanges,
  findPrivateTerm,
  fold,
  initProject,
  prepareSnapshot,
  publishSnapshot,
  pushDelay,
  pushShare,
  signRequest,
  writeZip,
} from '../../src/core/index.js';
import { SLOW } from '../slow.js';
import { assetInput, ev, tempProject } from './builders.js';

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function temp(): string {
  const { dir, cleanup } = tempProject();
  cleanups.push(cleanup);
  return dir;
}

/*
 * A stand-in page build: index.html, a script and a stylesheet that names a font.
 */
function viewerBuild(root: string): string {
  const dir = join(root, 'viewer');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(
    join(dir, 'index.html'),
    '<!doctype html><html><head><meta charset="UTF-8" /><link rel="icon" type="image/svg+xml" href="/favicon.svg" /><script type="module" src="/assets/index-a1.js"></script><link rel="stylesheet" href="/assets/index-b2.css"></head><body><div id="root"></div></body></html>',
  );
  writeFileSync(join(dir, 'assets', 'index-a1.js'), 'console.log(1)');
  writeFileSync(join(dir, 'assets', 'index-b2.css'), '@font-face{src:url(/assets/font-c3.woff2)}');
  writeFileSync(join(dir, 'assets', 'font-c3.woff2'), 'font');
  return dir;
}

// The hash of the take's bytes: a snapshot sends a media file only when it has its recorded hash.
const HEX_A = createHash('sha256').update('take bytes').digest('hex');
const HASH_A = `sha256:${HEX_A}`;

/*
 * A project with one run (r1) that has a prompt, a cost, spend events, a local path in a feed
 * line, and two asset records with the same content; and a second run (r2).
 */
function project(): { dir: string; home: string; viewerDir: string; take: string } {
  const root = temp();
  const dir = join(root, 'talks');
  const home = join(root, 'home');
  initProject(dir);
  mkdirSync(join(dir, 'assets', 'video'), { recursive: true });
  writeFileSync(join(dir, 'assets', 'video', 'take.mp4'), 'take bytes');
  writeFileSync(join(dir, 'assets', 'video', 'copy.mp4'), 'take bytes');
  const take = appendAsset(
    dir,
    assetInput({
      path: 'assets/video/take.mp4',
      hash: HASH_A,
      made: {
        tool: 'video.generate',
        prompt: 'a runner at dawn',
        settings: { source: `${dir}/sources/talk.mp4` },
        deterministic: false,
      },
      cost_usd: 0.6,
      rights: { source: `${home}/downloads/talk.mp4`, licence: 'CC0', ai_made: true, people: [] },
    }),
  );
  const copy = appendAsset(dir, assetInput({ path: 'assets/video/copy.mp4', hash: HASH_A }));
  for (const { run, by, type, data } of [
    ev('run.start', { title: 'Teaser', size: 'quick', budget_usd: 20, gates: 'checkpoints' }),
    ev('spend.reserve', { call: 'c1', provider: 'example', usd: 0.6 }),
    ev('spend.settle', { call: 'c1', usd: 0.6 }),
    ev('asset.add', { asset: take.id, slot: 'shot-1' }),
    ev('asset.add', { asset: copy.id }),
    ev('say', { text: `Cut saved to ${dir}/renders/cut.mp4 and /Users/someone/x.mp4` }),
    ev('doc.put', {
      block: 'concepts',
      id: 'concepts',
      body: { concepts: [{ id: 'a', title: 'Dawn', pitch: 'A run.', cost_usd: 4 }] },
    }),
    ev('share.push', { target: 'dir' }),
    ev(
      'run.start',
      { title: 'Other', size: 'quick', budget_usd: 5, gates: 'steer' },
      { run: 'r2' },
    ),
  ]) {
    appendEvent(dir, { run, by, type, data } as Parameters<typeof appendEvent>[1]);
  }
  return { dir, home, viewerDir: viewerBuild(root), take: take.id };
}

function snapshotOf(p: ReturnType<typeof project>, internals = false) {
  return prepareSnapshot({
    projectDir: p.dir,
    home: p.home,
    viewerDir: p.viewerDir,
    run: 'r1',
    internals,
    workflows: {},
    version: '0.0.0',
    at: '2026-12-03T01:00:00.000Z',
  });
}

describe('snapshot run.json', () => {
  it('leaves out prompts, costs, spend and local paths, and keeps only the run', () => {
    const p = project();

    const { json } = snapshotOf(p);

    expect(json.events.map((event) => event.type)).toEqual([
      'run.start',
      'asset.add',
      'asset.add',
      'say',
      'doc.put',
    ]);
    expect(json.events[0]!.data).toMatchObject({ budget_usd: 0 });
    expect(json.events[3]!.data).toEqual({
      text: 'Cut saved to [local path]/renders/cut.mp4 and [local path]',
    });
    expect(json.events[4]!.data).toMatchObject({
      body: { concepts: [{ id: 'a', title: 'Dawn', pitch: 'A run.' }] },
    });
    const take = json.assets.find((asset) => asset.id === p.take)!;
    expect(take.made).toEqual({ tool: 'video.generate', deterministic: false });
    expect(take.cost_usd).toBe(0);
    expect(take.rights.source).toBe('[local path]/downloads/talk.mp4');
    expect(JSON.stringify(json)).not.toContain(p.dir);
    expect(json.project).toEqual({ name: 'talks', dir: 'snapshot:r1' });
    expect(json.snapshot).toEqual({
      run: 'r1',
      at: '2026-12-03T01:00:00.000Z',
      internals: false,
      left_out: [],
    });
  });

  it('leaves out the file of a source unless --include-sources, and keeps its record', () => {
    const p = project();
    // A long talk the user brought in, and a clip cut from it as a take.
    mkdirSync(join(p.dir, 'sources'), { recursive: true });
    writeFileSync(join(p.dir, 'sources', 'talk.mp4'), Buffer.alloc(4 * 1024 * 1024));
    const source = appendAsset(
      p.dir,
      assetInput({
        path: 'sources/talk.mp4',
        hash: `sha256:${'5c'.repeat(32)}`,
        made: { tool: 'asset.add', deterministic: false },
      }),
    );
    appendEvent(p.dir, { run: 'r1', by: 'agent', type: 'asset.add', data: { asset: source.id } });

    const without = snapshotOf(p);
    const withSources = prepareSnapshot({
      projectDir: p.dir,
      home: p.home,
      viewerDir: p.viewerDir,
      run: 'r1',
      internals: false,
      includeSources: true,
      workflows: {},
      version: '0.0.0',
    });

    const sourcePath = `media/${'5c'.repeat(32)}.mp4`;
    expect(without.media.map((entry) => entry.path)).not.toContain(sourcePath);
    expect(without.json.snapshot.left_out).toEqual([source.id]);
    expect(without.json.assets.map((asset) => asset.id)).toContain(source.id);
    expect(withSources.media.map((entry) => entry.path)).toContain(sourcePath);
    expect(withSources.json.snapshot.left_out).toEqual([]);
  });

  it('leaves out a motion preview bundle unless the internals are kept, and ships its render', () => {
    const p = project();
    writeFileSync(join(p.dir, 'assets', 'video', 'preview.js'), 'preview bundle');
    writeFileSync(join(p.dir, 'assets', 'video', 'render.mp4'), 'render bytes');
    const preview = appendAsset(
      p.dir,
      assetInput({
        path: 'assets/video/preview.js',
        type: 'other',
        hash: `sha256:${'b7'.repeat(32)}`,
        made: { tool: 'motion.preview', deterministic: true, settings: { fps: 30 } },
      }),
    );
    const render = appendAsset(
      p.dir,
      assetInput({
        path: 'assets/video/render.mp4',
        hash: `sha256:${'c8'.repeat(32)}`,
        made: { tool: 'motion.render', deterministic: true },
      }),
    );
    for (const [asset, version] of [
      [preview.id, 1],
      [render.id, 2],
    ] as const) {
      appendEvent(p.dir, { run: 'r1', by: 'agent', type: 'asset.add', data: { asset } });
      appendEvent(p.dir, {
        run: 'r1',
        by: 'agent',
        type: 'version.add',
        data: { deliverable: 'title-card', version, asset },
      });
    }

    const without = snapshotOf(p);
    const withInternals = snapshotOf(p, true);

    expect(without.media.map((entry) => entry.asset)).not.toContain(preview.id);
    expect(without.media.map((entry) => entry.asset)).toContain(render.id);
    expect(without.json.snapshot.left_out).toEqual([preview.id]);
    // The record stays, so the page knows v1 was a preview and shows the render after it.
    expect(without.json.assets.find((asset) => asset.id === preview.id)?.made.tool).toBe(
      'motion.preview',
    );
    expect(withInternals.media.map((entry) => entry.asset)).toContain(preview.id);
    expect(withInternals.json.snapshot.left_out).toEqual([]);
  });

  it('ships a brought-in file that is a take of a slot or a version', () => {
    const p = project();
    writeFileSync(join(p.dir, 'assets', 'video', 'own.mp4'), 'own take');
    const own = appendAsset(
      p.dir,
      assetInput({
        path: 'assets/video/own.mp4',
        hash: `sha256:${'0e'.repeat(32)}`,
        made: { tool: 'asset.add', deterministic: false },
      }),
    );
    appendEvent(p.dir, {
      run: 'r1',
      by: 'agent',
      type: 'asset.add',
      data: { asset: own.id, slot: 'shot-2' },
    });

    const snapshot = snapshotOf(p);

    expect(snapshot.json.snapshot.left_out).toEqual([]);
    expect(snapshot.media.map((entry) => entry.asset)).toContain(own.id);
  });

  it('keeps the internals when asked', () => {
    const p = project();

    const { json } = snapshotOf(p, true);

    expect(json.events.map((event) => event.type)).toContain('spend.settle');
    const take = json.assets.find((asset) => asset.id === p.take)!;
    expect(take.made.prompt).toBe('a runner at dawn');
    expect(take.cost_usd).toBe(0.6);
    expect(json.snapshot.internals).toBe(true);
  });

  it('says of no work that it still runs, and names no process, also with the internals', () => {
    const p = project();
    const owner = { pid: 40404, host: 'machine-hash' };
    for (const { by, type, data } of [
      ev('work.start', { work: 'wk_dead', title: 'Rendering', part: 'shot-1', owner }),
      ev('work.end', { work: 'wk_dead', outcome: 'lost', reason: 'its process ended' }),
      ev('work.start', { work: 'wk_live', title: 'Mixing', owner }),
      ev('spend.reserve', { call: 'c2', provider: 'example', usd: 0.1, owner }),
      ev('output.show', { text: 'A hook', part: 'shot-1' }),
    ]) {
      appendEvent(p.dir, { run: 'r1', by, type, data } as Parameters<typeof appendEvent>[1]);
    }

    for (const internals of [false, true]) {
      const { json } = snapshotOf(p, internals);

      const text = JSON.stringify(json);
      expect(text).not.toContain('40404');
      expect(text).not.toContain('machine-hash');
      const state = fold(json.events, 'r1');
      expect(state.work).toEqual({});
      // What happened stays: the reader sees the failure and the early result.
      expect(state.brokenWork).toMatchObject([{ work: 'wk_dead', part: 'shot-1' }]);
      expect(state.shown).toMatchObject([{ text: 'A hook' }]);
    }
  });

  it('keeps the error text of a tool only with the internals, and always says that it failed', () => {
    const p = project();
    for (const { by, type, data } of [
      ev('work.start', { work: 'wk_tool', tool: 'video.generate', title: 'Making the clip' }),
      ev('work.end', {
        work: 'wk_tool',
        outcome: 'failed',
        reason: 'provider text: plan 7 is due',
      }),
      ev('work.start', { work: 'wk_hand', title: 'Drawing the cover' }),
      ev('work.end', { work: 'wk_hand', outcome: 'failed', reason: 'The font has no such letter' }),
    ]) {
      appendEvent(p.dir, { run: 'r1', by, type, data } as Parameters<typeof appendEvent>[1]);
    }
    const byHand = { work: 'wk_hand', outcome: 'failed', reason: 'The font has no such letter' };
    const brokenOf = (internals: boolean) =>
      fold(snapshotOf(p, internals).json.events, 'r1').brokenWork;

    expect(JSON.stringify(snapshotOf(p, false).json)).not.toContain('provider text');
    expect(brokenOf(false)).toMatchObject([{ work: 'wk_tool', outcome: 'failed' }, byHand]);
    expect(brokenOf(true)).toMatchObject([{ reason: 'provider text: plan 7 is due' }, byHand]);
  });

  it('names each media file by its content hash, so two assets with one content share a file', () => {
    const p = project();

    const snapshot = snapshotOf(p);

    const path = `media/${HEX_A}.mp4`;
    expect(snapshot.json.assets.map((asset) => asset.path)).toEqual([path, path]);
    expect(snapshot.media.map((entry) => entry.path)).toEqual([path, path]);
  });

  it('builds the run of another project the same way from the records alone', () => {
    const result = buildRunJson({
      events: [ev('run.start', { title: 'T', size: 'quick', budget_usd: 1, gates: 'steer' })],
      assets: [],
      run: 'r1',
      projectName: 'p',
      internals: false,
      includeSources: false,
      localDirs: [],
      workflows: {},
      version: '1',
      at: '2026-12-03T01:00:00.000Z',
    });

    expect(result.media).toEqual([]);
    expect(result.json.workflows).toEqual({});
  });

  it('hides the budget and still shows the final gate of a paid run as waiting after a change', () => {
    const shared = (budgets: number[]) => {
      const [start = 0, ...raised] = budgets;
      const { json } = buildRunJson({
        events: [
          ev(
            'run.start',
            { title: 'T', size: 'quick', budget_usd: start, gates: 'checkpoints' },
            { by: 'user' },
          ),
          ...raised.map((usd) => ev('budget.set', { usd }, { by: 'user' })),
          ev('gate.resolve', { gate: 'final', answer: 'approve' }, { by: 'user' }),
          ev('version.add', { deliverable: 'cut', version: 2, asset: 'as_v2' }),
        ],
        assets: [],
        run: 'r1',
        projectName: 'p',
        internals: false,
        includeSources: false,
        localDirs: [],
        workflows: {},
        version: '1',
        at: '2026-12-03T01:00:00.000Z',
      });
      return fold(json.events);
    };

    const changed = ['cut v2 (as_v2) was added'];
    expect(finalPassChanges(shared([7]))).toEqual(changed);
    expect(finalPassChanges(shared([0, 7]))).toEqual(changed);
    expect(finalPassChanges(shared([0]))).toEqual([]);
    expect(shared([7]).budgetUsd).toBeNull();
    expect(shared([7]).feed[0]?.text).toBe('Run started: T (quick, gates checkpoints)');
  });

  it('carries the wrap report, without spend or local paths unless internals are in', () => {
    const input = {
      events: [
        ev(
          'run.start',
          {
            title: 'Cut of /home/someone/talks/demo.mp4',
            size: 'quick' as const,
            budget_usd: 4,
            gates: 'steer' as const,
          },
          { by: 'user' },
        ),
      ],
      assets: [],
      run: 'r1',
      projectName: 'p',
      includeSources: false,
      localDirs: ['/home/someone/talks'],
      workflows: {},
      version: '1',
      at: '2026-12-03T01:00:00.000Z',
    };

    const shared = buildRunJson({ ...input, internals: false }).json.wrap;
    const internal = buildRunJson({ ...input, internals: true }).json.wrap;

    expect(shared).toMatchObject({ run: 'r1', state: 'open', spend: null });
    expect(shared.title).not.toContain('/home/someone');
    expect(internal).toMatchObject({
      title: 'Cut of /home/someone/talks/demo.mp4',
      spend: { budget_usd: 4, reserved_usd: 0, settled_usd: 0, providers: [] },
    });
  });
});

describe('snapshot page files', () => {
  it('loads its files from its own folder, carries the page CSP and says it is a snapshot', () => {
    const p = project();

    const snapshot = snapshotOf(p);

    const index = snapshot.viewer.find((file) => file.path === 'index.html')!.body as {
      data: string;
    };
    expect(index.data).toContain('src="./assets/index-a1.js"');
    expect(index.data).toContain('href="./favicon.svg"');
    expect(index.data).toContain('<meta name="mycs-snapshot" content="internals=off">');
    expect(index.data).toContain("connect-src 'self'");
    expect(index.data).not.toContain('frame-ancestors');
    const css = snapshot.viewer.find((file) => file.path === 'assets/index-b2.css')!.body as {
      data: string;
    };
    expect(css.data).toBe('@font-face{src:url(./font-c3.woff2)}');
  });
});

/*
 * A sink that records each write, over a real folder.
 */
class CountingSink implements Sink {
  readonly puts: string[] = [];
  constructor(private readonly inner: DirSink) {}
  has(path: string) {
    return this.inner.has(path);
  }
  put(path: string, body: SinkBody) {
    this.puts.push(path);
    return this.inner.put(path, body);
  }
}

describe('publishSnapshot', () => {
  it('writes each media content once, run.json last, and skips what the target has', async () => {
    const p = project();
    const out = join(temp(), 'out');
    const sink = new CountingSink(new DirSink(out));

    await publishSnapshot(snapshotOf(p), sink);
    const first = [...sink.puts];
    sink.puts.length = 0;
    await publishSnapshot(snapshotOf(p), sink);

    expect(first.filter((path) => path.startsWith('media/'))).toEqual([`media/${HEX_A}.mp4`]);
    expect(first.at(-1)).toBe('run.json');
    expect(sink.puts).toEqual(['index.html', 'run.json']);
    expect(readFileSync(join(out, 'media', `${HEX_A}.mp4`), 'utf8')).toBe('take bytes');
  });
});

describe('findPrivateTerm', () => {
  it('finds a term in any text, case-insensitive, and names its place, not the term', () => {
    const match = findPrivateTerm(
      [
        {
          file: 'run.json',
          value: { events: [{ id: 'ev_1', type: 'say', data: { text: 'for ZEBRA Co.' } }] },
        },
      ],
      ['other', 'zebra co'],
    );

    expect(match).toEqual({ term: 1, file: 'run.json', at: 'events[0] (say ev_1).data.text' });
  });

  it('finds nothing with an empty list', () => {
    expect(findPrivateTerm([{ file: 'f.html', value: 'anything' }], [])).toBeNull();
  });
});

describe('pushShare', () => {
  function dirPublisher(root: string): Publisher {
    return {
      target: 'dir',
      url: () => null,
      location: (id) => join(root, id),
      push: (snapshot, id) => publishSnapshot(snapshot, new DirSink(join(root, id))),
      remove: () => Promise.resolve(null),
    };
  }

  it('keeps the last good copy when a later push holds a private term', async () => {
    const p = project();
    const target = join(temp(), 'public');
    const publisher = dirPublisher(target);
    const settings = { private_terms: ['Zebra Holdings'] };
    const options = {
      projectDir: p.dir,
      run: 'r1',
      publisher,
      settings,
      settingsFile: '/home/settings.json',
      snapshot: () => snapshotOf(p),
    };
    const first = await pushShare(options);
    expect(first.kind).toBe('pushed');
    const id = first.kind === 'pushed' ? first.share.id : '';
    const good = readFileSync(join(target, id, 'run.json'), 'utf8');
    const leak = appendEvent(p.dir, {
      run: 'r1',
      by: 'agent',
      type: 'say',
      data: { text: 'Notes for zebra holdings' },
    });

    const second = await pushShare(options);

    expect(second).toMatchObject({ kind: 'refused', refusal: { code: 'private_term' } });
    const message = second.kind === 'refused' ? second.refusal.message : '';
    expect(message).toContain(
      `share.private_terms[0] at run.json events[5] (say ${leak.id}).data.text`,
    );
    expect(message.toLowerCase()).not.toContain('zebra');
    expect(readFileSync(join(target, id, 'run.json'), 'utf8')).toBe(good);
  });

  it('pushes nothing when the run has not changed', async () => {
    const p = project();
    const publisher = dirPublisher(join(temp(), 'public'));
    const options = {
      projectDir: p.dir,
      run: 'r1',
      publisher,
      settings: undefined,
      settingsFile: '/home/settings.json',
      snapshot: () => snapshotOf(p),
    };
    await pushShare(options);

    // A new snapshot time alone is no change.
    expect(await pushShare({ ...options, snapshot: () => ({ ...snapshotOf(p) }) })).toMatchObject({
      kind: 'unchanged',
    });
  });
});

describe('pushDelay', () => {
  it('pushes at once the first time and on an urgent change, else after the interval', () => {
    expect(pushDelay(null, false, 1000)).toBe(0);
    expect(pushDelay(1000, true, 2000)).toBe(0);
    expect(pushDelay(1000, false, 11_000)).toBe(20_000);
    expect(pushDelay(1000, false, 40_000)).toBe(0);
  });
});

describe('writeZip', SLOW, () => {
  it.skipIf(spawnSync('unzip', ['-v']).error !== undefined)(
    'writes a zip that unzip reads back whole',
    () => {
      const dir = temp();
      mkdirSync(join(dir, 'snap', 'media'), { recursive: true });
      writeFileSync(join(dir, 'snap', 'run.json'), '{"events":[]}\n');
      writeFileSync(join(dir, 'snap', 'media', 'a.bin'), Buffer.alloc(3 << 20, 7));

      writeZip(join(dir, 'snap'), ['media/a.bin', 'run.json'], join(dir, 'snap.zip'));

      const test = spawnSync('unzip', ['-t', join(dir, 'snap.zip')], { encoding: 'utf8' });
      expect(test.status).toBe(0);
      expect(test.stdout).toContain('No errors detected');
      const out = join(dir, 'out');
      spawnSync('unzip', ['-q', join(dir, 'snap.zip'), '-d', out]);
      expect(readdirSync(out).sort()).toEqual(['media', 'run.json']);
      expect(readFileSync(join(out, 'media', 'a.bin')).equals(Buffer.alloc(3 << 20, 7))).toBe(true);
    },
  );
});

describe('signRequest', () => {
  it('matches the GET Object example of the AWS Signature Version 4 documentation', () => {
    const headers = signRequest(
      {
        region: 'us-east-1',
        accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
        secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      },
      {
        method: 'GET',
        url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
        headers: { range: 'bytes=0-9' },
        payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        now: new Date('2013-05-24T00:00:00Z'),
      },
    );

    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });
});
