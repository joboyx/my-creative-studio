import { appendFileSync, copyFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Studio } from './studio.js';

/*
 * Jobs with many files, written straight to the logs: a job of 50 clips through the CLI would take
 * hundreds of commands.
 */

const id = (kind: string, n: number) => `${kind}_${String(n).padStart(26, '0')}`;

/**
 * Adds a free clips job `r2` that made one version of each of `count` clips, and ended. Each clip is
 * a copy of the first cut of the recorded run (9:16). Returns the title of each clip.
 */
export function addClipsJob(studio: Studio, count: number): string[] {
  const cut = studio.events().find((event) => event.type === 'version.add')!.data['asset'];
  const source = join(studio.project, 'assets/video.edit', `${String(cut)}.mp4`);
  const hash = `sha256:${createHash('sha256').update(readFileSync(source)).digest('hex')}`;
  const start = Date.now() - 3 * 60 * 60_000;
  const events: string[] = [];
  const assets: string[] = [];
  const add = (by: string, type: string, data: unknown) => {
    const n = events.length + 1;
    const at = new Date(start + n * 1000).toISOString();
    events.push(JSON.stringify({ v: 1, id: id('ev', n), at, run: 'r2', by, type, data }));
  };
  const clips = Array.from({ length: count }, (_, index) => ({
    id: `clip-${String(index + 1).padStart(2, '0')}`,
    title: `Harbour moment ${index + 1}`,
  }));
  add('user', 'run.start', {
    ...{ title: 'Harbour talk clips', size: 'quick', budget_usd: 0, gates: 'checkpoints' },
    workflow: 'clips',
  });
  add('agent', 'doc.put', {
    ...{ block: 'brief', id: 'brief' },
    body: { goal: 'The best moments of the harbour talk', platforms: ['reels', 'shorts'] },
  });
  add('agent', 'doc.put', {
    ...{ block: 'storyboard', id: 'plan' },
    body: {
      rows: clips.map((clip, index) => ({ ...clip, in_s: index * 60, out_s: index * 60 + 27 })),
    },
  });
  clips.forEach((clip, index) => {
    const asset = id('as', index + 1);
    const path = `assets/video.edit/${asset}.mp4`;
    copyFileSync(source, join(studio.project, path));
    assets.push(
      JSON.stringify({
        ...{ v: 1, id: asset, path, type: 'video', hash, parents: [], cost_usd: 0 },
        made: { tool: 'video.cut', deterministic: true },
        rights: { source: 'test pattern', licence: 'public-domain', ai_made: false, people: [] },
      }),
    );
    add('studio', 'asset.add', { asset, slot: clip.id });
    add('agent', 'version.add', { deliverable: clip.id, version: 1, asset });
  });
  add('agent', 'run.end', {});
  const folder = join(studio.project, '.my-creative-studio');
  // The records first: the page server reads them when an event names one.
  appendFileSync(join(folder, 'assets.jsonl'), `${assets.join('\n')}\n`);
  appendFileSync(join(folder, 'events.jsonl'), `${events.join('\n')}\n`);
  return clips.map((clip) => clip.title);
}
