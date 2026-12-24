import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { z } from 'zod';
import { parseHeader, splitNote } from './craft.js';
import { findInstalledFile } from './installed-file.js';
import { STUDIO_DIR } from './project-folder.js';
import { type DropInRoots, loadDropIns } from './settings/drop-ins.js';
import {
  type MediaKind,
  type SubWorkflowHeader,
  type WorkflowHeader,
  parseWorkflowStep,
  subWorkflowHeader,
  workflowHeader as workflowHeaderSchema,
  workflowName,
} from './schema/workflow.js';
import type { PartName, Stage } from './schema/event.js';

/**
 * Workflows: ready plans for one kind of job, as Markdown files with a header (`workflows/`), and
 * the sub-workflows they share (`workflows/sub/`), so one fix reaches every workflow that uses
 * one. Three layers, read in order: the **shipped** folder, the **studio home**
 * (`<home>/workflows/`) and the **project** (`<project>/.my-creative-studio/workflows/`). A file
 * with the same name in a later layer replaces the one before it, whole; a new name adds one.
 *
 * @module
 */

/**
 * What the studio page reads of one workflow: the page layout its header names for the stages
 * W3 to W5 (`batch`, `storyboard`, `clock`, `edit-room` or `rounds`), when it names one.
 */
export interface WorkflowLayout {
  /**
   * The `layout:` value of the workflow header.
   */
  layout?: string;
}

/**
 * Reads the top-level `key: value` lines of the header of a workflow file: the block between a
 * first line `---` and the next `---`, as in a skill file. A comment line (`#`), an indented line
 * and a list item are skipped, so only plain values come back; quotes around a value are removed.
 * A file with no header has no values. The page reads only `layout` with it, so a file that
 * `loadWorkflows` would refuse still gets its layout.
 */
export function workflowHeader(text: string): Record<string, string> {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return {};
  const header: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    if (line.trim() === '---') break;
    const match = /^([a-z][a-z0-9_-]*):\s*(.*)$/.exec(line);
    if (match === null) continue;
    const value = (match[2] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2');
    if (value !== '') header[match[1] as string] = value;
  }
  return header;
}

/**
 * Returns the layout of each workflow, by workflow name: the Markdown files in the shipped
 * `workflows/` folder and in the studio home's `workflows/` folder (a home file with the same name
 * replaces the shipped one). The name is the file name without `.md`, the name that
 * `mycs run start --workflow <name>` records.
 */
export function workflowLayouts(roots: DropInRoots): Record<string, WorkflowLayout> {
  const layouts: Record<string, WorkflowLayout> = {};
  for (const item of loadDropIns('workflows', roots).values()) {
    if (extname(item.path).toLowerCase() !== '.md' || item.id === 'README') continue;
    const { layout } = workflowHeader(readFileSync(item.path, 'utf8'));
    layouts[item.id] = layout === undefined ? {} : { layout };
  }
  return layouts;
}

/**
 * A layer of the workflows, in read order.
 */
export type WorkflowLayer = 'shipped' | 'home' | 'project';

/**
 * A workflow file that does not parse or does not fit its header schema. The message names the
 * file; the hint says how to fix it.
 */
export class WorkflowError extends Error {
  /**
   * The file.
   */
  readonly file: string;
  /**
   * What to do, as one line.
   */
  readonly hint: string;

  /**
   * Makes the error; the message starts with the file path.
   */
  constructor(file: string, message: string, hint: string) {
    super(`${file}: ${message}`);
    this.name = 'WorkflowError';
    this.file = file;
    this.hint = hint;
  }
}

/**
 * One workflow: its header, the file it comes from and its text without the header.
 */
export interface Workflow {
  /**
   * The name: the file name without `.md`.
   */
  name: string;
  /**
   * The header.
   */
  header: WorkflowHeader;
  /**
   * The layer of the file.
   */
  layer: WorkflowLayer;
  /**
   * The full path of the file.
   */
  path: string;
  /**
   * The Markdown text without the header.
   */
  text: string;
}

/**
 * One sub-workflow: a shared part of several workflows.
 */
export interface SubWorkflow {
  /**
   * The name: the file name without `.md`.
   */
  name: string;
  /**
   * The header.
   */
  header: SubWorkflowHeader;
  /**
   * The layer of the file.
   */
  layer: WorkflowLayer;
  /**
   * The full path of the file.
   */
  path: string;
  /**
   * The Markdown text without the header.
   */
  text: string;
}

/**
 * The three folders the workflows come from. A folder that does not exist has none.
 */
export interface WorkflowRoots {
  /**
   * The shipped `workflows/` folder.
   */
  shipped: string;
  /**
   * The studio home folder; its workflows are in `<home>/workflows/`.
   */
  home: string;
  /**
   * The project folder; its workflows are in `<project>/.my-creative-studio/workflows/`.
   */
  projectDir: string;
}

/**
 * All workflows and sub-workflows after the layers, each sorted by name.
 */
export interface WorkflowLibrary {
  /**
   * The workflows.
   */
  workflows: Workflow[];
  /**
   * The sub-workflows.
   */
  subs: SubWorkflow[];
}

/**
 * The shipped `workflows/` folder of this install.
 */
export function shippedWorkflowDir(): string {
  return findInstalledFile(import.meta.url, 'workflows');
}

/**
 * The workflows folder of the studio home: where `mycs workflow new` writes.
 */
export function homeWorkflowDir(home: string): string {
  return join(home, 'workflows');
}

/**
 * The workflows folder of a project.
 */
export function projectWorkflowDir(projectDir: string): string {
  return join(projectDir, STUDIO_DIR, 'workflows');
}

function markdownIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith('.md') &&
        entry.name !== 'README.md' &&
        !entry.name.startsWith('.'),
    )
    .map((entry) => join(dir, entry.name))
    .sort();
}

function schemaProblem(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.') || 'header'}: ${issue.message}`)
    .join('; ');
}

const HINT = 'fix the header of the workflow (see workflows/README.md)';

/**
 * Reads one workflow or sub-workflow file and checks its header against `schema`, and that its
 * `name` is its file name.
 */
export function readWorkflowFile<T extends { name: string }>(
  file: string,
  schema: z.ZodType<T>,
): { header: T; text: string } {
  const { header, body } = splitNote(readFileSync(file, 'utf8'));
  if (header === null) throw new WorkflowError(file, 'the workflow has no --- header', HINT);
  let raw: Record<string, string | string[]>;
  try {
    raw = parseHeader(header);
  } catch (error) {
    throw new WorkflowError(file, (error as Error).message, HINT);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new WorkflowError(file, schemaProblem(parsed.error), HINT);
  const name = file.split(/[\\/]/).pop()?.replace(/\.md$/, '');
  if (parsed.data.name !== name) {
    throw new WorkflowError(file, `the name "${parsed.data.name}" must be "${name}"`, HINT);
  }
  return { header: parsed.data, text: body };
}

/**
 * Loads the workflows and sub-workflows of the three layers: the shipped ones, then the studio
 * home's, then the project's, a later file replacing an earlier one of the same name. Throws a
 * WorkflowError that names the file for a header that does not fit its schema, and for a
 * workflow that names a sub-workflow no layer has.
 */
export function loadWorkflows(roots: WorkflowRoots): WorkflowLibrary {
  const layers: [WorkflowLayer, string][] = [
    ['shipped', roots.shipped],
    ['home', homeWorkflowDir(roots.home)],
    ['project', projectWorkflowDir(roots.projectDir)],
  ];
  const workflows = new Map<string, Workflow>();
  const subs = new Map<string, SubWorkflow>();
  for (const [layer, dir] of layers) {
    for (const path of markdownIn(dir)) {
      const { header, text } = readWorkflowFile(path, workflowHeaderSchema);
      workflows.set(header.name, { name: header.name, header, layer, path, text });
    }
    for (const path of markdownIn(join(dir, 'sub'))) {
      const { header, text } = readWorkflowFile(path, subWorkflowHeader);
      subs.set(header.name, { name: header.name, header, layer, path, text });
    }
  }
  for (const workflow of workflows.values()) {
    for (const sub of workflow.header['sub-workflows'] ?? []) {
      if (!subs.has(sub)) {
        throw new WorkflowError(
          workflow.path,
          `the sub-workflow "${sub}" does not exist`,
          `add workflows/sub/${sub}.md, or take it out of sub-workflows`,
        );
      }
    }
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return { workflows: [...workflows.values()].sort(byName), subs: [...subs.values()].sort(byName) };
}

/**
 * What a workflow calls the parts and the steps of its job, in plain words for the user.
 */
export interface WorkflowWords {
  /**
   * What one part is called, and several; undefined when the header does not say.
   */
  part?: PartName;
  /**
   * The name of the step at each stage and what the user sees from it.
   */
  steps: Partial<Record<Stage, { name: string; expect: string }>>;
}

/**
 * The words of the workflow a run follows, from its file in the latest layer that has it. The run
 * writes them into its log, so the page and a shared copy need no workflow file. They only help a
 * reader: a name with no file, and a file `mycs workflow show` would refuse, have no words.
 */
export function workflowWords(
  roots: WorkflowRoots,
  name: string | null | undefined,
): WorkflowWords {
  if (!workflowName.safeParse(name).success) return { steps: {} };
  const file = [projectWorkflowDir(roots.projectDir), homeWorkflowDir(roots.home), roots.shipped]
    .map((dir) => join(dir, `${name}.md`))
    .find((path) => existsSync(path));
  if (file === undefined) return { steps: {} };
  let header: WorkflowHeader;
  try {
    ({ header } = readWorkflowFile(file, workflowHeaderSchema));
  } catch (error) {
    if (error instanceof WorkflowError) return { steps: {} };
    throw error;
  }
  const steps = (header.steps ?? []).map((step) => {
    const { stage, ...words } = parseWorkflowStep(step);
    return [stage, words] as const;
  });
  const [one, many] = header.part ?? [];
  return {
    ...(one === undefined || many === undefined ? {} : { part: { one, many } }),
    steps: Object.fromEntries(steps),
  };
}

/**
 * The sub-workflows a workflow names, in its order.
 */
export function subWorkflowsOf(library: WorkflowLibrary, workflow: Workflow): SubWorkflow[] {
  return (workflow.header['sub-workflows'] ?? []).flatMap((name) => {
    const sub = library.subs.find((item) => item.name === name);
    return sub === undefined ? [] : [sub];
  });
}

/**
 * Every capability a workflow uses or needs, its sub-workflows' included, without repeats, in
 * the order they are named.
 */
export function capabilitiesOf(
  library: WorkflowLibrary,
  workflow: Workflow,
): { uses: string[]; needs: string[] } {
  const subs = subWorkflowsOf(library, workflow);
  const unique = (lists: (string[] | undefined)[]) => [...new Set(lists.flatMap((l) => l ?? []))];
  return {
    uses: unique([workflow.header.capabilities, ...subs.map((sub) => sub.header.capabilities)]),
    needs: unique([workflow.header.needs, ...subs.map((sub) => sub.header.needs)]),
  };
}

/**
 * Whether one capability can run on this machine: `ready` (a tool of the registry has it, its
 * requirements are met and, when it is paid, a provider of it has a key), `not_installed` (a tool
 * has it, but this machine misses a requirement of it, such as uv), `no_key` (only paid tools
 * have it and no provider of it has a key), or `no_tool` (no tool of this studio has it yet).
 */
export type CapabilityState = 'ready' | 'not_installed' | 'no_key' | 'no_tool';

/**
 * One tool as the capability states see it.
 */
export interface CapabilityTool {
  /**
   * The capability of the tool.
   */
  capability: string;
  /**
   * False for a paid tool whose capability has no provider with a key.
   */
  keyed: boolean;
  /**
   * The requirements of the tool that this machine misses (see `unmet` in
   * src/core/doctor/requirements.ts).
   */
  missing: readonly string[];
}

/**
 * The state of each capability (see `CapabilityState`) from the tools of the registry. A
 * `not_installed` capability names the requirements to add (those of its tool that misses the
 * fewest).
 */
export function capabilityStates(
  capabilities: readonly string[],
  tools: readonly CapabilityTool[],
): { capability: string; state: CapabilityState; requirements?: string[] }[] {
  return capabilities.map((capability) => {
    const own = tools.filter((tool) => tool.capability === capability);
    if (own.length === 0) return { capability, state: 'no_tool' };
    const keyed = own.filter((tool) => tool.keyed);
    if (keyed.length === 0) return { capability, state: 'no_key' };
    if (keyed.some((tool) => tool.missing.length === 0)) return { capability, state: 'ready' };
    const fewest = [...keyed].sort((a, b) => a.missing.length - b.missing.length)[0];
    return { capability, state: 'not_installed', requirements: [...(fewest?.missing ?? [])] };
  });
}

/**
 * What a brief asks for, as `mycs workflow find` takes it.
 */
export interface BriefQuery {
  /**
   * The media the user brings. `text` (the brief itself) always counts as given.
   */
  inputs: MediaKind[];
  /**
   * The outputs asked for: a kind, with an aspect when it matters (`video:9x16`).
   */
  outputs: string[];
  /**
   * The run size, when known.
   */
  size?: string;
}

/**
 * One workflow that fits a brief, with its score and the reasons.
 */
export interface WorkflowMatch {
  /**
   * The workflow.
   */
  workflow: Workflow;
  /**
   * The score: higher fits better.
   */
  score: number;
  /**
   * One line per point won or lost.
   */
  why: string[];
}

function splitOutput(output: string): { kind: string; aspect?: string } {
  const [kind = '', aspect] = output.split(':');
  return aspect === undefined ? { kind } : { kind, aspect };
}

/*
 * The points of one asked output against a workflow's outputs: 3 for the same kind and aspect
 * (no aspect on both counts as the same), 2 for the same kind where one side names no aspect, 1
 * for the same kind with another aspect, 0 for no output of that kind.
 */
function outputPoints(asked: string, offered: readonly string[]): number {
  const want = splitOutput(asked);
  let best = 0;
  for (const output of offered) {
    const have = splitOutput(output);
    if (have.kind !== want.kind) continue;
    const points =
      have.aspect === want.aspect
        ? 3
        : have.aspect === undefined || want.aspect === undefined
          ? 2
          : 1;
    best = Math.max(best, points);
  }
  return best;
}

/**
 * Ranks the workflows against a brief. A workflow fits only when it makes every asked output
 * kind. Its score: per asked output 3 (same kind and aspect), 2 (one side names no aspect) or 1
 * (another aspect); 1 when every output it makes fits an asked output with 2 or more (a workflow
 * made for exactly this job beats a broader one); per input it takes, 1 when the brief brings it
 * and −3 when not; −1 per input the brief brings that it does not take (`text` aside); 1 for the
 * same size. A workflow with a score of 0 or less does not fit. Ties go to the workflow with more real runs, then by name. A brief with no
 * outputs fits nothing.
 */
export function rankWorkflows(workflows: readonly Workflow[], brief: BriefQuery): WorkflowMatch[] {
  if (brief.outputs.length === 0) return [];
  const given = new Set<string>([...brief.inputs, 'text']);
  const matches = workflows.flatMap((workflow): WorkflowMatch[] => {
    const { header } = workflow;
    const why: string[] = [];
    let score = 0;
    for (const asked of brief.outputs) {
      const points = outputPoints(asked, header.outputs);
      if (points === 0) return [];
      score += points;
      why.push(`makes ${asked} (+${points})`);
    }
    const asked = (output: string) =>
      brief.outputs.some((wanted) => outputPoints(wanted, [output]) >= 2);
    if (header.outputs.every(asked)) {
      score += 1;
      why.push('makes only what the brief asks (+1)');
    }
    for (const input of header.inputs) {
      if (given.has(input)) {
        score += 1;
        why.push(`takes ${input}, which the brief brings (+1)`);
      } else {
        score -= 3;
        why.push(`needs ${input}, which the brief does not bring (−3)`);
      }
    }
    for (const input of brief.inputs) {
      if (input !== 'text' && !header.inputs.includes(input)) {
        score -= 1;
        why.push(`leaves the ${input} the brief brings unused (−1)`);
      }
    }
    if (brief.size !== undefined && brief.size === header.size) {
      score += 1;
      why.push(`size ${header.size} (+1)`);
    }
    return score > 0 ? [{ workflow, score, why }] : [];
  });
  const runs = (match: WorkflowMatch) => Number.parseInt(match.workflow.header.proven, 10);
  return matches.sort(
    (a, b) =>
      b.score - a.score || runs(b) - runs(a) || a.workflow.name.localeCompare(b.workflow.name),
  );
}
