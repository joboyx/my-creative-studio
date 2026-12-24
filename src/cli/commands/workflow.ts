import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type Command, InvalidArgumentError, Option } from 'commander';
import { parseHeader, splitNote } from '../../core/craft.js';
import { PROVIDER_KEY_ENV } from '../../core/provider-keys.js';
import {
  LAYOUTS,
  MEDIA_KINDS,
  type MediaKind,
  SIZES,
  type WorkflowHeader,
  mediaOutput,
  workflowHeader,
} from '../../core/schema/workflow.js';
import { loadModels } from '../../core/models.js';
import { studioHome } from '../../core/settings/home.js';
import type { Tool } from '../../core/tools/contract.js';
import {
  type SubWorkflow,
  type Workflow,
  type WorkflowLibrary,
  capabilitiesOf,
  capabilityStates,
  homeWorkflowDir,
  loadWorkflows,
  rankWorkflows,
  readWorkflowFile,
  shippedWorkflowDir,
  subWorkflowsOf,
} from '../../core/workflows.js';
import { projectDirOf } from '../context.js';
import { example } from '../help.js';
import { CliError, printJson } from '../output.js';
import { availableModels } from './models.js';
import { machineRequirements } from './tools.js';
import { unmet } from '../../core/doctor/requirements.js';

function library(command: Command): WorkflowLibrary {
  return loadWorkflows({
    shipped: shippedWorkflowDir(),
    home: studioHome(),
    projectDir: projectDirOf(command),
  });
}

function parseList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
}

function parseKinds(value: string): MediaKind[] {
  const kinds = parseList(value);
  const wrong = kinds.filter((kind) => !(MEDIA_KINDS as readonly string[]).includes(kind));
  if (wrong.length > 0) {
    throw new InvalidArgumentError(`${wrong.join(', ')}: use ${MEDIA_KINDS.join(', ')}.`);
  }
  return kinds as MediaKind[];
}

function parseOutputs(value: string): string[] {
  const outputs = parseList(value);
  for (const output of outputs) {
    if (!mediaOutput.safeParse(output).success) {
      throw new InvalidArgumentError(
        `${output}: use video, audio, image or 3d, with an aspect such as video:9x16.`,
      );
    }
  }
  return outputs;
}

function summary(workflow: Workflow) {
  const { header } = workflow;
  return {
    name: workflow.name,
    summary: header.summary,
    inputs: header.inputs,
    outputs: header.outputs,
    size: header.size,
    layout: header.layout,
    proven: header.proven,
    layer: workflow.layer,
  };
}

/*
 * The state of each capability on this machine: the registry tools with the requirements this
 * machine misses (the same checks as mycs doctor and mycs tools), and for a paid tool the
 * providers with a key. A paid capability with no key names the variables that would add it.
 */
function machineStates(command: Command, tools: readonly Tool[], capabilities: string[]) {
  const used = tools.filter((tool) => capabilities.includes(tool.entry.capability));
  const paid = used.filter((tool) => tool.entry.paid);
  const keyed = new Set<string>(
    paid.length > 0 ? availableModels(command).models.map((model) => model.capability) : [],
  );
  const results = machineRequirements(used);
  const states = capabilityStates(
    capabilities,
    used.map((tool) => ({
      capability: tool.entry.capability,
      keyed: !tool.entry.paid || keyed.has(tool.entry.capability),
      missing: unmet(tool.entry, results),
    })),
  );
  const models = paid.length > 0 ? loadModels(studioHome()) : [];
  return states.map((item) => {
    const ids = tools
      .filter((tool) => tool.entry.capability === item.capability)
      .map((tool) => tool.entry.id);
    if (item.state !== 'no_key') return { ...item, tools: ids };
    const keys = [
      ...new Set(
        models
          .filter((model) => model.capability === item.capability)
          .map((model) => PROVIDER_KEY_ENV[model.provider]),
      ),
    ];
    return { ...item, tools: ids, keys };
  });
}

function findOne(lib: WorkflowLibrary, name: string): Workflow | SubWorkflow {
  const sub = /^sub\/(.+)$/.exec(name)?.[1];
  const found =
    sub === undefined
      ? lib.workflows.find((workflow) => workflow.name === name.replace(/\.md$/, ''))
      : lib.subs.find((item) => item.name === sub.replace(/\.md$/, ''));
  if (found === undefined) {
    throw new CliError(
      `no workflow "${name}"`,
      'run mycs workflow list for the names; a sub-workflow is sub/<name>',
    );
  }
  return found;
}

function isWorkflow(item: Workflow | SubWorkflow): item is Workflow {
  return 'proven' in item.header;
}

function yamlValue(value: string): string {
  return /[:#,[\]'"]/.test(value) ? `'${value.replaceAll("'", "''")}'` : value;
}

/**
 * The header of a workflow file as text, in the key order of the schema.
 */
export function headerText(header: WorkflowHeader): string {
  const lines = Object.entries(header).flatMap(([key, value]) => {
    if (value === undefined) return [];
    // A step is a sentence and may hold a comma, so the steps go one on a line.
    if (key === 'steps') return ['steps:', ...(header.steps ?? []).map((step) => `  - ${step}`)];
    if (Array.isArray(value)) return [`${key}: [${value.map(yamlValue).join(', ')}]`];
    return [`${key}: ${key === 'summary' || key === 'proven' ? value : yamlValue(value)}`];
  });
  return ['---', ...lines, '---'].join('\n');
}

interface NewOptions {
  from?: string;
  file?: string;
  summary?: string;
  inputs?: MediaKind[];
  outputs?: string[];
  size?: string;
  layout?: string;
  subWorkflows?: string[];
  capabilities?: string[];
  needs?: string[];
  craft?: string[];
  checks?: string;
  replace?: boolean;
}

/*
 * The header and text of a new workflow: the --from workflow first, then the header of --file
 * (when it has one), then the flags. The words of the page (`part` and `steps`) go with the text
 * they tell, so a file brings its own or has none. It always starts at 0 real runs.
 */
function newWorkflow(
  name: string,
  options: NewOptions,
  lib: WorkflowLibrary,
  projectDir: string,
): { header: WorkflowHeader; text: string } {
  let base: Record<string, unknown> = {};
  let text = '';
  if (options.from !== undefined) {
    const from = findOne(lib, options.from);
    if (!isWorkflow(from)) {
      throw new CliError(`${options.from} is a sub-workflow`, 'pass a workflow name to --from');
    }
    base = { ...from.header };
    text = from.text;
  }
  if (options.file !== undefined) {
    const path = resolve(projectDir, options.file);
    if (!existsSync(path)) {
      throw new CliError(`no file ${options.file}`, 'write the steps to a Markdown file first');
    }
    const note = splitNote(readFileSync(path, 'utf8'));
    // The part and the steps of --from tell its own text, which the file replaces.
    delete base.part;
    delete base.steps;
    if (note.header !== null) base = { ...base, ...parseHeader(note.header) };
    text = note.body;
  }
  if (text.trim() === '') {
    throw new CliError(
      'the workflow has no steps',
      'pass --file with the steps as Markdown, or --from a workflow to start from',
    );
  }
  const flags: Record<string, unknown> = {
    summary: options.summary,
    inputs: options.inputs,
    outputs: options.outputs,
    size: options.size,
    layout: options.layout,
    'sub-workflows': options.subWorkflows,
    capabilities: options.capabilities,
    needs: options.needs,
    craft: options.craft,
    checks: options.checks,
  };
  const merged = {
    ...base,
    ...Object.fromEntries(Object.entries(flags).filter(([, value]) => value !== undefined)),
    name,
    proven: '0 real runs',
  };
  const parsed = workflowHeader.safeParse(merged);
  if (!parsed.success) {
    const problems = parsed.error.issues.map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`,
    );
    throw new CliError(
      `the workflow header does not fit: ${problems.join('; ')}`,
      'pass the missing values as flags (see mycs workflow new --help), or --from a workflow',
    );
  }
  const missing = (parsed.data['sub-workflows'] ?? []).filter(
    (sub) => !lib.subs.some((item) => item.name === sub),
  );
  if (missing.length > 0) {
    throw new CliError(
      `no sub-workflow ${missing.join(', ')}`,
      'run mycs workflow list --json for the sub-workflow names',
    );
  }
  // Keep the key order of the schema, whatever order the parts came in.
  const header = Object.fromEntries(
    Object.keys(workflowHeader.shape).flatMap((key) =>
      key in parsed.data ? [[key, parsed.data[key as keyof WorkflowHeader]]] : [],
    ),
  ) as WorkflowHeader;
  return { header, text };
}

/**
 * Registers `mycs workflow list|show|find|new`: the workflows and sub-workflows, from the shipped
 * folder, the studio home (`<home>/workflows/`) and the project
 * (`.my-creative-studio/workflows/`), a later layer replacing a file of the same name.
 */
export function register(program: Command, tools: readonly Tool[]): void {
  const workflow = program
    .command('workflow')
    .description('Find, read and save workflows: ready plans for one kind of job');

  const list = workflow
    .command('list')
    .description('List the workflows with their inputs, outputs, size and real runs')
    .option('--json', 'print the workflows and sub-workflows as JSON for agents and scripts')
    .action((options: { json?: boolean }, self: Command) => {
      const lib = library(self);
      if (options.json) {
        printJson({
          workflows: lib.workflows.map(summary),
          sub_workflows: lib.subs.map((sub) => ({
            name: sub.name,
            summary: sub.header.summary,
            layer: sub.layer,
          })),
        });
        return;
      }
      const lines = lib.workflows.map(
        (item) =>
          `${item.name}  ${item.header.inputs.join(',')} → ${item.header.outputs.join(',')}  ${item.header.size}  ${item.header.proven}  ${item.layer}  ${item.header.summary}`,
      );
      process.stdout.write(`${lines.length === 0 ? 'No workflows.' : lines.join('\n')}\n`);
    });
  example(list, 'mycs workflow list --json');

  const show = workflow
    .command('show')
    .description(
      'Print one workflow with its sub-workflows, and the capabilities it needs that this machine lacks',
    )
    .argument('<name>', 'the workflow name (clips), or sub/<name> for a sub-workflow')
    .option('--json', 'print the workflow as JSON for agents and scripts')
    .action((name: string, options: { json?: boolean }, self: Command) => {
      const lib = library(self);
      const found = findOne(lib, name);
      if (!isWorkflow(found)) {
        if (options.json) {
          printJson({ ...found.header, layer: found.layer, path: found.path, text: found.text });
        } else {
          process.stdout.write(`sub/${found.name} · ${found.layer}\n\n${found.text}\n`);
        }
        return;
      }
      const subs = subWorkflowsOf(lib, found);
      const { uses, needs } = capabilitiesOf(lib, found);
      const states = machineStates(self, tools, [...new Set([...uses, ...needs])]);
      const missing = states.filter((item) => item.state !== 'ready');
      if (options.json) {
        printJson({
          ...summary(found),
          header: found.header,
          path: found.path,
          capabilities: states,
          missing: missing.map((item) => item.capability),
          sub_workflows: subs.map((sub) => ({
            name: sub.name,
            layer: sub.layer,
            path: sub.path,
            text: sub.text,
          })),
          text: found.text,
        });
        return;
      }
      const head = [
        `${found.name} · ${found.header.size} · layout ${found.header.layout} · ${found.header.proven} · ${found.layer}`,
        missing.length === 0
          ? 'Capabilities: all ready on this machine.'
          : `Missing on this machine: ${missing
              .map((item) =>
                item.state === 'no_tool'
                  ? `${item.capability} (no tool yet)`
                  : item.state === 'not_installed'
                    ? `${item.capability} (not installed: ${(item.requirements ?? []).join(', ')}; mycs doctor shows how)`
                    : `${item.capability} (no provider key: ${('keys' in item ? item.keys : []).join(' or ')})`,
              )
              .join('; ')}`,
      ];
      const parts = subs.map((sub) => `\n---\n\n# Sub-workflow: ${sub.name}\n\n${sub.text}`);
      process.stdout.write(`${[...head, '', found.text, ...parts].join('\n')}\n`);
    });
  example(show, 'mycs workflow show clips', 'mycs workflow show sub/captions --json');

  const find = workflow
    .command('find')
    .description(
      "Rank the workflows against the brief's inputs and outputs; pick is the best fit, or null for none",
    )
    .requiredOption(
      '--outputs <outputs>',
      'what the brief asks for, comma-separated: video, audio, image or 3d, with an aspect such as video:9x16',
      parseOutputs,
    )
    .option(
      '--inputs <kinds>',
      `what the user brings, comma-separated: ${MEDIA_KINDS.join(', ')}`,
      parseKinds,
      [],
    )
    .addOption(new Option('--size <size>', 'the run size, when known').choices(SIZES))
    .option('--json', 'print the ranking as JSON for agents and scripts')
    .action(
      (
        options: { outputs: string[]; inputs: MediaKind[]; size?: string; json?: boolean },
        self: Command,
      ) => {
        const lib = library(self);
        const ranked = rankWorkflows(lib.workflows, {
          inputs: options.inputs,
          outputs: options.outputs,
          ...(options.size === undefined ? {} : { size: options.size }),
        });
        const pick = ranked[0]?.workflow.name ?? null;
        if (options.json) {
          printJson({
            pick,
            matches: ranked.map((match) => ({
              ...summary(match.workflow),
              score: match.score,
              why: match.why,
            })),
          });
          return;
        }
        const lines =
          pick === null
            ? ['No workflow fits: write "workflow": "none" in the brief and plan your own steps.']
            : [
                `Pick: ${pick} (mycs workflow show ${pick})`,
                ...ranked.map(
                  (match) =>
                    `${match.score}  ${match.workflow.name}  ${match.workflow.header.summary}`,
                ),
              ];
        process.stdout.write(`${lines.join('\n')}\n`);
      },
    );
  example(
    find,
    'mycs workflow find --inputs video --outputs video:9x16',
    'mycs workflow find --inputs text --outputs image --json',
  );

  const create = workflow
    .command('new')
    .description(
      'Save a workflow of your own to the studio home, for later runs; a shipped one of the same name is replaced for you',
    )
    .argument('<name>', 'the workflow name: lowercase words joined by -, such as talk-recap')
    .option('--from <workflow>', 'start from this workflow: its header and steps')
    .option('--file <path>', 'the steps as a Markdown file (a header in it is read too)')
    .option('--summary <text>', 'one line: what the workflow makes')
    .option('--inputs <kinds>', `what the user brings: ${MEDIA_KINDS.join(', ')}`, parseKinds)
    .option('--outputs <outputs>', 'what it makes, such as video:9x16,image', parseOutputs)
    .addOption(new Option('--size <size>', 'the usual run size').choices(SIZES))
    .addOption(new Option('--layout <layout>', 'the page layout of W3 to W5').choices(LAYOUTS))
    .option('--sub-workflows <names>', 'the sub-workflows it uses, comma-separated', parseList)
    .option('--capabilities <names>', 'the tool capabilities it uses, comma-separated', parseList)
    .option('--needs <names>', 'capabilities it needs that have no tool yet', parseList)
    .option('--craft <ids>', 'the craft notes its steps link, comma-separated', parseList)
    .option('--checks <profile>', 'the check profile, such as social-9x16')
    .option('--replace', 'replace a workflow of that name in the studio home')
    .action((name: string, options: NewOptions, self: Command) => {
      const lib = library(self);
      const { header, text } = newWorkflow(name, options, lib, projectDirOf(self));
      const dir = homeWorkflowDir(studioHome());
      const path = join(dir, `${header.name}.md`);
      if (existsSync(path) && options.replace !== true) {
        throw new CliError(
          `the studio home already has a workflow ${header.name}`,
          'pick another name, or pass --replace to replace it',
        );
      }
      const shadows = lib.workflows.find(
        (item) => item.name === header.name && item.layer === 'shipped',
      );
      mkdirSync(dir, { recursive: true });
      const before = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
      writeFileSync(path, `${headerText(header)}\n\n${text.trim()}\n`);
      // Read it back as every later command will; a file that does not load is never left.
      try {
        readWorkflowFile(path, workflowHeader);
      } catch (error) {
        if (before === undefined) rmSync(path);
        else writeFileSync(path, before);
        throw error;
      }
      printJson({
        name: header.name,
        path,
        layer: 'home',
        ...(shadows === undefined ? {} : { replaces: 'shipped' }),
      });
    });
  example(
    create,
    'mycs workflow new talk-recap --from clips --file work/workflow.md --summary "Three clips and a recap card from a talk"',
  );
}
