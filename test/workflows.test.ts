import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findNote, loadCraft } from '../src/core/craft.js';
import {
  type Workflow,
  WorkflowError,
  capabilitiesOf,
  loadWorkflows,
  rankWorkflows,
  workflowWords,
} from '../src/core/workflows.js';
import { readEvents } from '../src/core/index.js';
import { FAKE_TOOL_BUNDLE, cliRunner } from './cli/bundle.js';
import type { FakeMachine } from './core/fake-probe.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const shipped = join(repoRoot, 'workflows');
const temps: string[] = [];

function temp(): string {
  const dir = makeTempDir('mycs-workflows-');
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

// The capability of every tool in the registry.
const registry = new Set(
  readdirSync(join(repoRoot, 'data', 'tools'))
    .filter((name) => name.endsWith('.json'))
    .map(
      (name) =>
        (
          JSON.parse(readFileSync(join(repoRoot, 'data', 'tools', name), 'utf8')) as {
            capability: string;
          }
        ).capability,
    ),
);

describe('the shipped workflows', () => {
  const library = loadWorkflows({ shipped, home: temp(), projectDir: temp() });
  const craft = loadCraft({ shipped: join(repoRoot, 'craft'), home: temp(), projectDir: temp() });

  it('are the 15 templates of the design, each unproven until a real run passes', () => {
    expect(library.workflows.map((workflow) => workflow.name)).toEqual([
      'avatar-spokesperson',
      'clips',
      'documentary-montage',
      'dubbing',
      'explainer',
      'motion-graphics',
      'music-video',
      'product-promo',
      'scene-3d',
      'screen-demo',
      'short-film',
      'still-image',
      'talking-head',
      'variants',
      'voiceover-podcast',
    ]);
    for (const workflow of library.workflows) {
      expect(workflow.header.proven, workflow.name).toBe('0 real runs');
    }
  });

  it('share the clips parts as sub-workflows, and every sub-workflow has a user', () => {
    const clips = library.workflows.find((workflow) => workflow.name === 'clips');
    expect(clips?.header['sub-workflows']).toEqual(
      expect.arrayContaining(['transcribe', 'pick-moments', 'captions', 'platform-delivery']),
    );
    const used = new Set(library.workflows.flatMap((w) => w.header['sub-workflows'] ?? []));
    for (const sub of library.subs) expect(used, sub.name).toContain(sub.name);
    for (const sub of ['transcribe', 'captions', 'review-rounds']) {
      const users = library.workflows.filter((w) => w.header['sub-workflows']?.includes(sub));
      expect(users.length, sub).toBeGreaterThan(2);
    }
  });

  it('name only capabilities of the registry, and needs only capabilities it lacks today', () => {
    for (const item of [...library.workflows, ...library.subs]) {
      for (const capability of item.header.capabilities ?? []) {
        expect(registry, `${item.name} uses ${capability}`).toContain(capability);
      }
      // A capability that gains a tool moves from needs to capabilities.
      for (const capability of item.header.needs ?? []) {
        expect(registry, `${item.name} needs ${capability}`).not.toContain(capability);
      }
    }
  });

  it('name sub-workflows in their steps only when the header lists them', () => {
    for (const workflow of library.workflows) {
      const named = [...workflow.text.matchAll(/sub-workflows? \*\*([a-z0-9-]+)\*\*/g)].map(
        (match) => match[1],
      );
      expect(named.length, workflow.name).toBeGreaterThan(0);
      for (const name of named) {
        expect(workflow.header['sub-workflows'], `${workflow.name} names ${name}`).toContain(name);
      }
    }
  });

  it('link craft notes that exist, in the header and in the steps', () => {
    for (const item of [...library.workflows, ...library.subs]) {
      const linked = [
        ...(item.header.craft ?? []),
        ...[...item.text.matchAll(/mycs craft show ([A-Za-z0-9/.-]+)/g)].map((m) => m[1] ?? ''),
      ];
      expect(linked.length, item.name).toBeGreaterThan(0);
      for (const id of linked) {
        expect('note' in findNote(craft, id), `${item.name} links ${id}`).toBe(true);
      }
    }
  });

  it('name check profiles that exist, and link the files of their sub-workflows', () => {
    const profiles = readdirSync(join(repoRoot, 'data', 'checks')).map((n) =>
      n.replace('.json', ''),
    );
    for (const workflow of library.workflows) {
      if (workflow.header.checks !== undefined) expect(profiles).toContain(workflow.header.checks);
      for (const [, link] of workflow.text.matchAll(/\]\((sub\/[a-z0-9-]+\.md)\)/g)) {
        expect(existsSync(join(shipped, link ?? '')), `${workflow.name} links ${link}`).toBe(true);
      }
    }
  });

  it('name one part and several, and every stage of their text with what the user sees from it', () => {
    const subs = new Map(library.subs.map((sub) => [sub.name, sub.text]));
    for (const { name, header, text } of library.workflows) {
      const texts = [text, ...(header['sub-workflows'] ?? []).map((sub) => subs.get(sub) ?? '')];
      // The stages of a heading such as "## Production and post (W3, W4)", and of the commands.
      const named = texts.flatMap((part) =>
        [...part.matchAll(/^#+ .*$|mycs stage W\d/gm)].flatMap(
          ([line]) => line.match(/W[0-7]/g) ?? [],
        ),
      );
      const { part, steps } = workflowWords({ shipped, home: temp(), projectDir: temp() }, name);

      expect(part, name).toEqual({ one: expect.any(String), many: expect.any(String) });
      expect(Object.keys(steps).sort(), name).toEqual([...new Set(named)].sort());
      // The agent enters each step with a command, but for the wrap, which follows the end.
      for (const stage of Object.keys(steps).filter((stage) => stage !== 'W7')) {
        expect(texts.join('\n'), name).toContain(`mycs stage ${stage}`);
      }
    }
  });

  it('carry a stage-by-stage guide: brief questions, review checks and delivery checks', () => {
    for (const workflow of library.workflows) {
      expect(workflow.text, workflow.name).toMatch(
        /^## Brief \(W0\)|^### 1\. Start \(W0, brief\)/m,
      );
      expect(workflow.text, workflow.name).toMatch(/Review/);
      expect(workflow.text, workflow.name).toMatch(/Deliver/);
      expect(workflow.text, workflow.name).toContain(
        `mycs run start --title "<title>" --size ${workflow.header.size} --workflow ${workflow.name}`,
      );
    }
  });
});

/*
 * The plans of a workflow text: its JSON examples with rows.
 */
function planExamples(text: string): string[] {
  return [...text.matchAll(/^```json\n([\s\S]*?)^```$/gm)]
    .map((match) => match[1] ?? '')
    .filter((json) => json.includes('"rows"'));
}

function header(name: string, extra = ''): string {
  return [
    '---',
    `name: ${name}`,
    'summary: A made-up job',
    'inputs: [video]',
    "outputs: ['video:9x16']",
    'size: quick',
    'layout: batch',
    'capabilities: [video.edit]',
    'proven: 0 real runs',
    ...(extra === '' ? [] : [extra]),
    '---',
    '',
  ].join('\n');
}

describe('loadWorkflows', () => {
  it('lets the studio home replace a shipped workflow and the project replace both', () => {
    const home = temp();
    const projectDir = temp();
    write(join(home, 'workflows', 'clips.md'), `${header('clips')}\nHome clips.`);
    write(join(home, 'workflows', 'teaser.md'), `${header('teaser')}\nHome teaser.`);
    write(
      join(projectDir, '.my-creative-studio', 'workflows', 'teaser.md'),
      `${header('teaser')}\nProject teaser.`,
    );
    write(
      join(home, 'workflows', 'sub', 'captions.md'),
      '---\nname: captions\nsummary: My captions\n---\nAlways at top.',
    );

    const library = loadWorkflows({ shipped, home, projectDir });

    const byName = (name: string) => library.workflows.find((w) => w.name === name);
    expect(byName('clips')).toMatchObject({ layer: 'home', text: 'Home clips.' });
    expect(byName('teaser')).toMatchObject({ layer: 'project', text: 'Project teaser.' });
    expect(byName('explainer')?.layer).toBe('shipped');
    expect(library.subs.find((sub) => sub.name === 'captions')).toMatchObject({
      layer: 'home',
      text: 'Always at top.',
    });
  });

  it('refuses a header that does not fit, naming the file and the field', () => {
    const home = temp();
    const file = join(home, 'workflows', 'teaser.md');
    write(file, header('teaser').replace('proven: 0 real runs\n', ''));

    expect(() => loadWorkflows({ shipped, home, projectDir: temp() })).toThrowError(
      new WorkflowError(
        file,
        'proven: Invalid input: expected string, received undefined',
        'fix the header of the workflow (see workflows/README.md)',
      ),
    );
  });

  it('refuses a part with one word and a step with nothing to see', () => {
    const home = temp();
    const file = join(home, 'workflows', 'teaser.md');
    const load = () => loadWorkflows({ shipped, home, projectDir: temp() });

    write(file, header('teaser', 'part: [clip]'));
    expect(load).toThrow(/part: must be the word for one part and for many/);
    write(file, header('teaser', 'steps:\n  - W2: Choose the moments'));
    expect(load).toThrow(/steps\.0: must be "<stage>: <the step> -> <what the user sees/);
    write(file, header('teaser', 'steps:\n  - W2: Choose -> a list\n  - W2: Cut -> a clip'));
    expect(load).toThrow(/steps: must name each stage once/);
  });

  it('refuses a name that is not the file name, and a sub-workflow no layer has', () => {
    const home = temp();
    write(join(home, 'workflows', 'teaser.md'), header('trailer'));
    expect(() => loadWorkflows({ shipped, home, projectDir: temp() })).toThrow(
      /teaser\.md: the name "trailer" must be "teaser"/,
    );

    write(join(home, 'workflows', 'teaser.md'), header('teaser', 'sub-workflows: [colour-grade]'));
    expect(() => loadWorkflows({ shipped, home, projectDir: temp() })).toThrow(
      /teaser\.md: the sub-workflow "colour-grade" does not exist/,
    );
  });

  it('reads a list that Prettier wrapped over several lines', () => {
    const home = temp();
    write(
      join(home, 'workflows', 'teaser.md'),
      header('teaser', 'gates:\n  [\n    brief,\n    final,\n  ]'),
    );
    const teaser = loadWorkflows({ shipped, home, projectDir: temp() }).workflows.find(
      (w) => w.name === 'teaser',
    );
    expect(teaser?.header.gates).toEqual(['brief', 'final']);
  });
});

describe('workflowWords', () => {
  it('reads the words of the latest layer, and none from a file without them', () => {
    const roots = { shipped, home: temp(), projectDir: temp() };
    expect(workflowWords(roots, 'clips')).toMatchObject({
      part: { one: 'clip', many: 'clips' },
      steps: { W2: { name: 'Choose the moments' } },
    });

    write(join(roots.home, 'workflows', 'clips.md'), header('clips'));
    expect(workflowWords(roots, 'clips')).toEqual({ steps: {} });

    write(
      join(roots.projectDir, '.my-creative-studio', 'workflows', 'clips.md'),
      header('clips', 'part: [cut, cuts]\nsteps:\n  - W3: Cut, then trim -> each cut, in order'),
    );
    expect(workflowWords(roots, 'clips')).toEqual({
      part: { one: 'cut', many: 'cuts' },
      steps: { W3: { name: 'Cut, then trim', expect: 'each cut, in order' } },
    });
  });

  it('has none for a run with no workflow, an unknown one, and a file that does not load', () => {
    const roots = { shipped, home: temp(), projectDir: temp() };
    write(join(roots.home, 'workflows', 'teaser.md'), 'No header.');
    for (const name of [null, undefined, 'none', '../clips', 'teaser']) {
      expect(workflowWords(roots, name), String(name)).toEqual({ steps: {} });
    }
  });
});

describe('rankWorkflows', () => {
  const library = loadWorkflows({ shipped, home: temp(), projectDir: temp() });
  const names = (matches: { workflow: Workflow }[]) => matches.map((m) => m.workflow.name);

  it('ranks the workflow made for exactly the brief first, and leaves out what cannot make it', () => {
    const ranked = rankWorkflows(library.workflows, { inputs: ['video'], outputs: ['video:9x16'] });
    expect(ranked[0]).toMatchObject({ score: 5 });
    expect(names(ranked)[0]).toBe('clips');
    expect(ranked[0]?.why).toEqual([
      'makes video:9x16 (+3)',
      'makes only what the brief asks (+1)',
      'takes video, which the brief brings (+1)',
    ]);
    // A promo needs product photos the brief does not bring; audio and images it cannot make.
    expect(names(ranked)).not.toContain('product-promo');
    expect(names(ranked)).not.toContain('voiceover-podcast');
    expect(names(ranked)).not.toContain('still-image');
  });

  it('picks still image for a still, over the 3D scene that can also make one', () => {
    for (const output of ['image', 'image:1x1']) {
      const ranked = rankWorkflows(library.workflows, { inputs: ['text'], outputs: [output] });
      expect(names(ranked).slice(0, 2), output).toEqual(['still-image', 'scene-3d']);
    }
  });

  it('fits nothing for a brief with no outputs, or one no workflow makes', () => {
    expect(rankWorkflows(library.workflows, { inputs: ['video'], outputs: [] })).toEqual([]);
    // The 3D scene makes a 3D file from text, but would leave all four sources unused.
    const three = rankWorkflows(library.workflows, {
      inputs: ['video', 'audio', 'image', '3d'],
      outputs: ['3d'],
    });
    expect(names(three)).toEqual([]);
    expect(names(rankWorkflows(library.workflows, { inputs: [], outputs: ['3d'] }))).toEqual([
      'scene-3d',
    ]);
  });

  it('gives the same size a point', () => {
    const quick = rankWorkflows(library.workflows, {
      inputs: ['text'],
      outputs: ['video'],
      size: 'quick',
    });
    expect(quick[0]).toMatchObject({ workflow: { name: 'motion-graphics' } });
    expect(quick[0]?.why).toContain('size quick (+1)');
  });

  it('counts the capabilities of the sub-workflows with the workflow', () => {
    const clips = library.workflows.find((w) => w.name === 'clips');
    const { uses } = capabilitiesOf(library, clips!);
    expect(uses).toEqual(expect.arrayContaining(['speech.transcribe', 'deliver.platform']));
  });
});

/*
 * The machine the workflow tests describe (see test/fixtures/fake-tool/fake-machine.ts): ffmpeg
 * and uv, so the answer of "ready on this machine" does not depend on the machine running them.
 */
const READY: FakeMachine = {
  tools: { ffmpeg: 'ffmpeg version 7.1', ffprobe: 'ffprobe version 7.1', uv: 'uv 0.5.1' },
};

describe('mycs workflow', SLOW, () => {
  let home: string;
  let project: string;
  let machine: FakeMachine;
  const cli = cliRunner({
    project: () => project,
    home: () => home,
    bundle: FAKE_TOOL_BUNDLE,
    env: () => ({ MYCS_TEST_MACHINE: JSON.stringify(machine) }),
  });

  beforeEach(() => {
    home = temp();
    project = temp();
    machine = READY;
    mkdirSync(join(project, '.my-creative-studio'));
  });

  it('says which capability misses a requirement on this machine, from the same list as mycs doctor', () => {
    machine = { tools: { ffmpeg: 'ffmpeg version 7.1', ffprobe: 'ffprobe version 7.1' } };

    const still = cli.ok('workflow', 'show', 'still-image', '--json') as {
      capabilities: { capability: string; state: string; requirements?: string[] }[];
      missing: string[];
    };

    expect(still.capabilities.find((c) => c.capability === 'image.upscale')).toEqual({
      capability: 'image.upscale',
      state: 'not_installed',
      requirements: ['uv'],
      tools: ['image.upscale'],
    });
    expect(still.missing).toContain('image.upscale');
    expect(cli.text('workflow', 'show', 'still-image').stdout.split('\n')[1]).toContain(
      'image.upscale (not installed: uv; mycs doctor shows how)',
    );
  });

  it('lists the workflows and sub-workflows as one JSON line', () => {
    const listed = cli.ok('workflow', 'list', '--json') as {
      workflows: { name: string; layer: string; proven: string }[];
      sub_workflows: { name: string }[];
    };
    expect(listed.workflows).toHaveLength(15);
    expect(listed.workflows[1]).toMatchObject({
      name: 'clips',
      inputs: ['video'],
      outputs: ['video:9x16'],
      size: 'standard',
      layout: 'batch',
      proven: '0 real runs',
      layer: 'shipped',
    });
    expect(listed.sub_workflows.map((sub) => sub.name)).toEqual(
      expect.arrayContaining(['transcribe', 'pick-moments', 'captions', 'platform-delivery']),
    );
  });

  it('finds clips for a 9:16 video brief and still image for a still', () => {
    const found = cli.ok(
      'workflow',
      'find',
      '--inputs',
      'video',
      '--outputs',
      'video:9x16',
      '--json',
    );
    expect(found['pick']).toBe('clips');
    expect((found['matches'] as unknown[])[0]).toMatchObject({ name: 'clips', score: 5 });
    expect(
      cli.ok('workflow', 'find', '--inputs', 'text', '--outputs', 'image', '--json'),
    ).toMatchObject({ pick: 'still-image' });
    const sources = ['--outputs', '3d', '--inputs', 'video,audio,image,3d'];
    expect(cli.ok('workflow', 'find', ...sources, '--json')).toEqual({ pick: null, matches: [] });
    const none = cli.text('workflow', 'find', ...sources);
    expect(none.stdout).toContain('"workflow": "none"');
  });

  it('exits 1 naming the bad value of --outputs and --inputs', () => {
    const result = cli.json('workflow', 'find', '--outputs', 'film');
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr).error).toContain('film: use video, audio, image or 3d');
  });

  it('shows a workflow with its sub-workflows, and the capabilities this machine lacks', () => {
    const clips = cli.ok('workflow', 'show', 'clips', '--json') as {
      sub_workflows: { name: string }[];
      missing: string[];
      text: string;
    };
    expect(clips.sub_workflows.map((sub) => sub.name)).toEqual([
      'transcribe',
      'pick-moments',
      'captions',
      'review-rounds',
      'platform-delivery',
      'wrap',
    ]);
    expect(clips.missing).toEqual([]);

    // The tests run with no provider key, so the paid image tool cannot run either.
    const still = cli.ok('workflow', 'show', 'still-image', '--json') as {
      capabilities: { capability: string; state: string; keys?: string[] }[];
      missing: string[];
    };
    expect(still.missing).toEqual(['image.generate', 'image.edit']);
    expect(still.capabilities[0]).toMatchObject({
      capability: 'image.generate',
      state: 'no_key',
      keys: expect.arrayContaining(['FAL_KEY']),
    });
    const state = (capability: string) =>
      still.capabilities.find((c) => c.capability === capability)?.state;
    expect(state('image.upscale')).toBe('ready');
    expect(state('image.edit')).toBe('no_key');
    expect(state('deliver.file')).toBe('ready');

    const text = cli.text('workflow', 'show', 'still-image');
    expect(text.stdout.split('\n')[1]).toBe(
      `Missing on this machine: image.generate (no provider key: ${still.capabilities[0]?.keys?.join(' or ')}); image.edit (no provider key: FAL_KEY)`,
    );

    // A needed capability with no tool in the registry, in a workflow of the studio home.
    write(
      join(home, 'workflows', 'shaky-walk.md'),
      [
        '---',
        'name: shaky-walk',
        'summary: Steady a handheld walk and cut it short',
        'inputs: [video]',
        "outputs: ['video:16x9']",
        'size: quick',
        'layout: batch',
        'gates: [final]',
        'capabilities: [video.edit]',
        'needs: [video.stabilize]',
        'proven: 0 real runs',
        '---',
        '',
        '# Shaky walk',
        '',
      ].join('\n'),
    );
    const shaky = cli.ok('workflow', 'show', 'shaky-walk', '--json') as {
      capabilities: { capability: string; state: string }[];
      missing: string[];
    };
    expect(shaky.missing).toEqual(['video.stabilize']);
    expect(shaky.capabilities.find((c) => c.capability === 'video.stabilize')?.state).toBe(
      'no_tool',
    );
    expect(cli.text('workflow', 'show', 'shaky-walk').stdout.split('\n')[1]).toBe(
      'Missing on this machine: video.stabilize (no tool yet)',
    );
    expect(cli.text('workflow', 'show', 'clips').stdout).toContain('# Sub-workflow: captions');
    expect(cli.ok('workflow', 'show', 'sub/captions', '--json')).toMatchObject({
      name: 'captions',
      layer: 'shipped',
    });
  });

  it('saves a new workflow to the studio home only, and refuses to overwrite it', () => {
    write(
      join(project, 'work', 'workflow.md'),
      '# Talk recap\n\n## Steps\n\nCut, caption, recap card.',
    );

    const saved = cli.ok(
      'workflow',
      'new',
      'talk-recap',
      '--from',
      'clips',
      '--file',
      'work/workflow.md',
      '--summary',
      'Three clips and a recap card from a talk',
    );

    const path = join(home, 'workflows', 'talk-recap.md');
    expect(saved).toEqual({ name: 'talk-recap', path, layer: 'home' });
    expect(existsSync(join(project, '.my-creative-studio', 'workflows'))).toBe(false);
    expect(cli.ok('workflow', 'show', 'talk-recap', '--json')).toMatchObject({
      name: 'talk-recap',
      summary: 'Three clips and a recap card from a talk',
      inputs: ['video'],
      outputs: ['video:9x16'],
      proven: '0 real runs',
      layer: 'home',
      sub_workflows: [
        { name: 'transcribe' },
        { name: 'pick-moments' },
        { name: 'captions' },
        { name: 'review-rounds' },
        { name: 'platform-delivery' },
        { name: 'wrap' },
      ],
      text: '# Talk recap\n\n## Steps\n\nCut, caption, recap card.',
    });

    const again = cli.json('workflow', 'new', 'talk-recap', '--from', 'clips');
    expect(again.status).toBe(1);
    expect(JSON.parse(again.stderr)).toEqual({
      error: 'the studio home already has a workflow talk-recap',
      hint: 'pick another name, or pass --replace to replace it',
    });

    expect(cli.ok('workflow', 'new', 'clips', '--from', 'clips', '--size', 'quick')).toEqual({
      name: 'clips',
      path: join(home, 'workflows', 'clips.md'),
      layer: 'home',
      replaces: 'shipped',
    });
    expect(cli.ok('workflow', 'show', 'clips', '--json')).toMatchObject({
      size: 'quick',
      layer: 'home',
    });
  });

  it('has one plan example per shipped workflow, which doc put accepts', () => {
    cli.ok('run', 'start', '--title', 'T', '--size', 'quick', '--budget', '0', '--by', 'user');
    const { workflows } = loadWorkflows({ shipped, home, projectDir: project });
    for (const { name, text } of workflows) {
      const examples = planExamples(text);
      expect(examples, name).toHaveLength(1);
      write(join(project, 'work', 'plan.json'), examples[0] as string);
      const put = cli.json('doc', 'put', 'storyboard', name, '--file', 'work/plan.json');
      expect(put, `${name}: ${put.stderr}`).toMatchObject({ status: 0 });
    }
  });

  it('writes the words of the workflow into the log of the run', () => {
    cli.ok('run', 'start', '--title', 'T', '--size', 'quick', '--workflow', 'clips');
    cli.ok('stage', 'W0');

    expect(readEvents(project).map((event) => event.data)).toEqual([
      expect.objectContaining({ workflow: 'clips', part_name: { one: 'clip', many: 'clips' } }),
      {
        stage: 'W0',
        name: 'Agree on the brief',
        expect: 'the brief, with your platforms and the length',
      },
    ]);
  });

  it('runs a workflow of the user that names no parts and no steps', () => {
    write(join(home, 'workflows', 'teaser.md'), `${header('teaser')}\nCut it.`);

    expect(cli.ok('workflow', 'show', 'teaser', '--json')).toMatchObject({ layer: 'home' });
    cli.ok('run', 'start', '--title', 'T', '--size', 'quick', '--workflow', 'teaser');
    cli.ok('stage', 'W3');

    const [start, stage] = readEvents(project).map((event) => event.data);
    expect(start).not.toHaveProperty('part_name');
    expect(stage).toEqual({ stage: 'W3' });
  });

  it('keeps the parts and the steps of the workflow a new one starts from', () => {
    cli.ok('workflow', 'new', 'talk-recap', '--from', 'clips');

    const roots = { shipped, home, projectDir: project };
    expect(workflowWords(roots, 'talk-recap')).toEqual(workflowWords(roots, 'clips'));
  });

  it('takes the words of the page from the file that replaces the text, or has none', () => {
    const path = join(project, 'work', 'workflow.md');
    const create = (name: string, text: string) => {
      write(path, text);
      cli.ok('workflow', 'new', name, '--from', 'clips', '--file', 'work/workflow.md');
      return workflowWords({ shipped, home, projectDir: project }, name);
    };
    const part = 'part: [picture, pictures]';
    const steps = 'steps:\n  - W3: Make the pictures -> each picture, as soon as it is made';

    expect(create('no-words', 'Make the pictures.')).toEqual({ steps: {} });
    expect(create('part-only', `---\n${part}\n---\nMake them.`)).toEqual({
      part: { one: 'picture', many: 'pictures' },
      steps: {},
    });
    expect(create('both', `---\n${part}\n${steps}\n---\nMake them.`)).toEqual({
      part: { one: 'picture', many: 'pictures' },
      steps: {
        W3: { name: 'Make the pictures', expect: 'each picture, as soon as it is made' },
      },
    });
  });

  it('writes nothing for a workflow whose header does not fit', () => {
    write(join(project, 'work', 'workflow.md'), 'Steps.');

    const result = cli.json('workflow', 'new', 'teaser', '--file', 'work/workflow.md');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr).error).toMatch(/^the workflow header does not fit: summary:/);
    expect(existsSync(join(home, 'workflows'))).toBe(false);
  });
});
