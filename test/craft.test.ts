import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import modelList from '../data/models.json' with { type: 'json' };
import { registerDoctor } from '../src/cli/commands/doctor.js';
import {
  type CraftNote,
  findNote,
  loadCraft,
  parseHeader,
  staleEngineNotes,
} from '../src/core/craft.js';
import { craftDoctorCheck } from '../src/core/doctor/craft.js';
import { SHIPPED_KINDS } from '../src/core/schema/craft.js';
import { cliRunner } from './cli/bundle.js';
import { runCommand } from './cli/harness.js';
import { fakeProbe } from './core/fake-probe.js';
import { shippedTools } from './core/registry.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const shipped = join(repoRoot, 'craft');
const temps: string[] = [];

function temp(): string {
  const dir = makeTempDir('mycs-craft-');
  temps.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of temps.splice(0)) removeTempDir(dir);
});

function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

// The shipped library alone: an empty studio home and project.
function shippedNotes(): CraftNote[] {
  return loadCraft({ shipped, home: temp(), projectDir: temp() });
}

describe('the shipped craft notes', () => {
  const notes = shippedNotes();
  const ids = new Set(notes.map((note) => note.id));
  const models = modelList.models;

  it('load: every header fits the schema, its id is its path and its kind is its folder', () => {
    expect(notes.length).toBeGreaterThanOrEqual(25);
    for (const note of notes) expect(SHIPPED_KINDS, note.id).toContain(note.kind);
    for (const kind of SHIPPED_KINDS) {
      expect(
        notes.some((note) => note.kind === kind),
        kind,
      ).toBe(true);
    }
  });

  it('have a stage guide for each stage W0 to W7', () => {
    for (const stage of ['W0', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7']) {
      const found = findNote(notes, stage);
      expect('note' in found && found.note.kind, stage).toBe('stage');
    }
  });

  it('name sources that exist: a repo file for "mycs <path>", and an adapted-from notice for OpenMontage', () => {
    for (const note of notes) {
      const text = readFileSync(note.parts[0]?.path ?? '', 'utf8');
      for (const source of note.sources) {
        if (source.startsWith('mycs ')) {
          expect(existsSync(join(repoRoot, source.slice(5))), `${note.id}: ${source}`).toBe(true);
        }
      }
      if (note.sources.some((source) => source.startsWith('OpenMontage '))) {
        const header = text.split(/^---$/m)[1] ?? '';
        expect(header, note.id).toMatch(/^# Adapted from OpenMontage \S+[\s\S]*?modified/m);
      }
    }
  });

  it('cover every model of data/models.json with one engine note, and list only models that exist', () => {
    const modelIds = new Set(models.map((model) => model.id));
    for (const note of notes.filter((n) => n.kind === 'engine')) {
      for (const id of note.models) expect(modelIds, `${note.id}: ${id}`).toContain(id);
    }
    for (const model of models) {
      const note = notes.find((n) => n.id === model.craft);
      expect(note?.kind, `${model.id} craft ${model.craft}`).toBe('engine');
      expect(note?.models, model.id).toContain(model.id);
    }
  });

  it('are linked from the tool registry by ids that exist', () => {
    const dir = join(repoRoot, 'data', 'tools');
    const links = readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .flatMap((name) => {
        const entry = JSON.parse(readFileSync(join(dir, name), 'utf8')) as { craft?: string[] };
        return (entry.craft ?? []).map((id) => `${name}: ${id}`);
      });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(ids, link).toContain(link.split(': ')[1]);
  });

  it('point only to notes that exist', () => {
    for (const note of notes) {
      for (const match of note.text.matchAll(
        /`((?:engines|techniques|principles|stages)\/[a-z0-9.-]+)`/g,
      )) {
        expect(ids, `${note.id} links ${match[1]}`).toContain(match[1]);
      }
    }
  });

  /*
   * The leak gate's private denylist lives outside the repo, so tests cannot read it; it runs on
   * commit and push. This checks the shapes that are private anywhere: a home path and an e-mail.
   */
  it('hold no home path and no e-mail address', () => {
    for (const note of notes) {
      const text = readFileSync(note.parts[0]?.path ?? '', 'utf8');
      expect(text, note.id).not.toMatch(/\/(Users|home)\/[a-z]/);
      expect(text, note.id).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
    }
  });
});

describe('parseHeader', () => {
  it('reads values, inline lists and item lists, and skips comments', () => {
    expect(
      parseHeader([
        '# Adapted from somewhere; modified.',
        'id: engines/demo',
        "title: 'A: title'",
        'models: [a-1, b-2]',
        'sources:',
        '  - https://example.com/a',
        '  - mycs data/models.json',
      ]),
    ).toEqual({
      id: 'engines/demo',
      title: 'A: title',
      models: ['a-1', 'b-2'],
      sources: ['https://example.com/a', 'mycs data/models.json'],
    });
  });

  it('rejects a line that is not key: value', () => {
    expect(() => parseHeader(['just words'])).toThrow('is not "key: value"');
  });
});

const NOTE = (id: string, extra = '') =>
  [
    '---',
    `id: ${id}`,
    'kind: engine',
    'title: Demo engine',
    'verified: 2026-09-01',
    'models: [demo-1]',
    'sources:',
    '  - https://example.com/demo',
    extra,
    '---',
    '',
    '# Demo engine',
    '',
    'Shipped text.',
  ].join('\n');

describe('loadCraft merges the layers', () => {
  let roots: { shipped: string; home: string; projectDir: string };

  beforeEach(() => {
    roots = { shipped: temp(), home: temp(), projectDir: temp() };
    write(join(roots.shipped, 'engines', 'demo.md'), NOTE('engines/demo'));
  });

  it('appends a home note, then a project note, under their headings', () => {
    write(join(roots.home, 'craft', 'engines', 'demo.md'), 'Use seed 7 for this look.');
    write(
      join(roots.projectDir, '.my-creative-studio', 'craft', 'engines', 'demo.md'),
      '---\nsources: [https://example.com/run]\n---\nThis project: 9:16 only.',
    );

    const [note] = loadCraft(roots);

    expect(note?.text).toBe(
      '# Demo engine\n\nShipped text.' +
        '\n\n## From your studio home\n\nUse seed 7 for this look.' +
        '\n\n## From this project\n\nThis project: 9:16 only.',
    );
    expect(note?.parts.map((part) => [part.layer, part.merge])).toEqual([
      ['shipped', undefined],
      ['home', 'append'],
      ['project', 'append'],
    ]);
    expect(note?.sources).toEqual(['https://example.com/demo', 'https://example.com/run']);
    expect(note?.verified).toBe('2026-09-01');
  });

  it('replaces the text and facts before it with merge: replace', () => {
    write(join(roots.home, 'craft', 'engines', 'demo.md'), 'Home text.');
    write(
      join(roots.projectDir, '.my-creative-studio', 'craft', 'engines', 'demo.md'),
      '---\nmerge: replace\nverified: 2026-11-30\n---\n# Our engine\n\nOnly this.',
    );

    const [note] = loadCraft(roots);

    expect(note).toMatchObject({
      title: 'Our engine',
      verified: '2026-11-30',
      sources: [],
      models: ['demo-1'],
      text: '# Our engine\n\nOnly this.',
    });
  });

  it('adds a note at a new path, with its kind from the folder', () => {
    write(join(roots.home, 'craft', 'gotchas', 'loud-intros.md'), '# Loud intros\n\nCut them.');

    const note = loadCraft(roots).find((n) => n.id === 'gotchas/loud-intros');

    expect(note).toMatchObject({ kind: 'gotcha', title: 'Loud intros', verified: null });
  });

  it('refuses a new note outside a kind folder with no kind, naming the file and the fix', () => {
    const file = join(roots.projectDir, '.my-creative-studio', 'craft', 'look-bible.md');
    write(file, '# Look bible');

    expect(() => loadCraft(roots)).toThrow(`${file}: a new note needs a kind`);
  });

  it('refuses a shipped note whose id is not its path', () => {
    write(join(roots.shipped, 'engines', 'other.md'), NOTE('engines/demo'));

    expect(() => loadCraft(roots)).toThrow('the id "engines/demo" must be "engines/other"');
  });
});

describe('findNote', () => {
  const notes = shippedNotes();

  it('finds a note by id, by file name and a stage by W<n>', () => {
    const name = (query: string) => {
      const found = findNote(notes, query);
      return 'note' in found ? found.note.id : found.candidates;
    };
    expect(name('engines/seedance')).toBe('engines/seedance');
    expect(name('seedance')).toBe('engines/seedance');
    expect(name('W5')).toBe('stages/w5-review');
    expect(name('nothing')).toEqual([]);
  });
});

describe('staleEngineNotes', () => {
  const note = (verified: string | null, models: string[]): CraftNote => ({
    id: 'engines/demo',
    kind: 'engine',
    title: 'Demo',
    verified,
    sources: [],
    models,
    parts: [],
    text: '',
  });
  const NOW = new Date('2026-12-03T12:00:00Z');

  it('passes a note verified 90 days ago whose models were checked before it', () => {
    const result = staleEngineNotes(
      [note('2026-09-04', ['demo-1'])],
      [{ id: 'demo-1', checked: '2026-09-01' }],
      NOW,
    );
    expect(result).toEqual({ stale: [], uncovered: [] });
  });

  it('flags age over 90 days, a changed model, a missing model and an uncovered model', () => {
    const result = staleEngineNotes(
      [note('2026-09-02', ['demo-1', 'gone-1'])],
      [
        { id: 'demo-1', checked: '2026-10-15' },
        { id: 'new-1', checked: '2026-10-15' },
      ],
      NOW,
    );
    expect(result).toEqual({
      stale: [
        {
          id: 'engines/demo',
          reasons: [
            'verified 2026-09-02, 92 days ago',
            'model demo-1 changed on 2026-10-15, after 2026-09-02',
            'model gone-1 is not in the model list',
          ],
        },
      ],
      uncovered: ['new-1'],
    });
  });
});

describe('the craft doctor check', () => {
  it('is ok for the shipped notes on the day they were verified', () => {
    const check = craftDoctorCheck(
      { shipped, home: temp(), projectDir: temp() },
      new Date('2026-12-03T12:00:00Z'),
    );
    expect(check).toMatchObject({ id: 'craft', status: 'ok', fix: null });
    expect(check.found).toMatch(/^\d+ notes; 18 engine notes current$/);
  });

  it('warns 91 days later, and when a home drop-in changes a model', () => {
    const later = craftDoctorCheck(
      { shipped, home: temp(), projectDir: temp() },
      new Date('2027-03-04T12:00:00Z'),
    );
    expect(later.status).toBe('warn');
    expect(later.found).toContain('stale engines/seedance (verified 2026-12-03, 91 days ago)');

    const home = temp();
    const seedance = modelList.models.find((model) => model.id === 'replicate-seedance-1-lite');
    write(
      join(home, 'models', 'replicate-seedance-1-lite.json'),
      JSON.stringify({ ...seedance, checked: '2026-12-20' }),
    );
    const changed = craftDoctorCheck(
      { shipped, home, projectDir: temp() },
      new Date('2026-12-21T12:00:00Z'),
    );
    expect(changed).toMatchObject({
      status: 'warn',
      found:
        'stale engines/seedance (model replicate-seedance-1-lite changed on 2026-12-20, after 2026-12-03)',
    });
  });

  it('shows in mycs doctor --json with the clock the command is given', async () => {
    const home = temp();
    const probe = fakeProbe({ platform: 'darwin', env: { MY_CREATIVE_STUDIO_HOME: home } });
    const doctor = (program: Command) =>
      registerDoctor(program, {
        tools: shippedTools(),
        probe,
        now: () => new Date('2027-06-01T00:00:00Z'),
      });

    const result = await runCommand(doctor, ['doctor', '--json', '--project', temp()]);

    const craft = (
      JSON.parse(result.stdout) as { id: string; status: string; found: string }[]
    ).find((check) => check.id === 'craft');
    expect(craft?.status).toBe('warn');
    expect(craft?.found).toContain('stale engines/elevenlabs (verified 2026-12-03, 180 days ago)');
  });
});

describe('mycs craft', SLOW, () => {
  let home: string;
  let project: string;
  const cli = cliRunner({ project: () => project, home: () => home });

  beforeEach(() => {
    home = temp();
    project = temp();
    mkdirSync(join(project, '.my-creative-studio'));
  });

  it('lists the notes of one kind as one JSON line', () => {
    const { notes } = cli.ok('craft', 'list', '--kind', 'stage', '--json') as {
      notes: { id: string; kind: string; layers: string[] }[];
    };
    expect(notes.map((note) => note.id)).toEqual([
      'stages/w0-brief',
      'stages/w1-concept',
      'stages/w2-pre-production',
      'stages/w3-production',
      'stages/w4-post',
      'stages/w5-review',
      'stages/w6-delivery',
      'stages/w7-wrap',
    ]);
    expect(notes[0]).toMatchObject({ kind: 'stage', layers: ['shipped'] });
  });

  it('shows a stage guide with the home and project lessons appended', () => {
    write(join(home, 'craft', 'stages', 'w5-review.md'), 'Ask the reviewer for a score out of 10.');
    write(
      join(project, '.my-creative-studio', 'craft', 'stages', 'w5-review.md'),
      'The user wants the logo in the last 2 s.',
    );

    const shown = cli.ok('craft', 'show', 'W5', '--json') as {
      id: string;
      layers: string[];
      text: string;
    };
    expect(shown.id).toBe('stages/w5-review');
    expect(shown.layers).toEqual(['shipped', 'home', 'project']);
    expect(shown.text).toMatch(
      /\n\n## From your studio home\n\nAsk the reviewer for a score out of 10\.\n\n## From this project\n\nThe user wants the logo in the last 2 s\.$/,
    );

    const text = cli.text('craft', 'show', 'stages/w5-review');
    expect(text.status).toBe(0);
    expect(text.stdout.split('\n')[0]).toBe(
      'stages/w5-review · stage · verified 2026-12-03 · shipped + home + project',
    );
  });

  it('exits 1 with a hint for an unknown note and for a bad note file', () => {
    const unknown = cli.json('craft', 'show', 'engines/nothing');
    expect(unknown.status).toBe(1);
    expect(JSON.parse(unknown.stderr)).toEqual({
      error: 'no craft note "engines/nothing"',
      hint: 'run mycs craft list for the note ids',
    });

    const file = join(home, 'craft', 'engines', 'seedance.md');
    write(file, '---\nmerge: sometimes\n---\nText.');
    const bad = cli.json('craft', 'list');
    expect(bad.status).toBe(1);
    expect(JSON.parse(bad.stderr)).toMatchObject({
      error: expect.stringContaining(`${file}: merge:`),
      hint: 'fix the header of the note, or remove the file',
    });
  });

  it("lists a tool's craft notes under Read first in its help", () => {
    const help = cli.text('run', 'video.generate', '--help');
    expect(help.stdout).toContain('Read first:\n  $ mycs craft show techniques/video-prompting');
  });
});
