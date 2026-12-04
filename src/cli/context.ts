import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Command } from 'commander';
import { type EventInputOf, readEvents } from '../core/log.js';
import { STUDIO_DIR } from '../core/project-folder.js';
import { fold } from '../core/projection.js';
import type { RunState } from '../core/run-state.js';
import type { EventOf, EventType, StudioEvent } from '../core/schema/event.js';
import { studioHome } from '../core/settings/home.js';
import { loadSettings } from '../core/settings/load.js';
import type { LoadedSettings } from '../core/settings/schema.js';
import { type WriteResult, writeEvent } from '../core/writer.js';
import { CliError, Refusal, printJsonError } from './output.js';

/**
 * The global options every command reads: the project folder and the run.
 */
export interface GlobalOptions {
  /**
   * The project folder; defaults to the current folder.
   */
  project?: string;
  /**
   * The run id; defaults to the latest run started in the project.
   */
  run?: string;
}

/**
 * What a command works on: the project folder, the studio home folder and the loaded settings.
 */
export interface ProjectContext {
  /**
   * The absolute project folder.
   */
  projectDir: string;
  /**
   * The studio home folder (`MY_CREATIVE_STUDIO_HOME` or the platform default).
   */
  home: string;
  /**
   * The merged settings: shipped defaults, home, project.
   */
  settings: LoadedSettings;
}

/**
 * A project context with the run a command acts on.
 */
export interface RunContext extends ProjectContext {
  /**
   * The run id.
   */
  run: string;
}

/**
 * Returns the absolute project folder: `--project <dir>`, else the current folder.
 */
export function projectDirOf(command: Command): string {
  const { project } = command.optsWithGlobals<GlobalOptions>();
  return resolve(project ?? process.cwd());
}

/**
 * Returns the absolute project folder of `--project` (or the current folder), and fails with a
 * hint when it is not a studio project (no `.my-creative-studio/` folder): a typo in the path
 * must not start a new log somewhere else.
 */
export function existingProjectDir(command: Command): string {
  const projectDir = projectDirOf(command);
  if (!existsSync(join(projectDir, STUDIO_DIR))) {
    throw new CliError(
      `${projectDir} is not a studio project (no ${STUDIO_DIR} folder)`,
      `run mycs init ${projectDir} first`,
    );
  }
  return projectDir;
}

/**
 * Resolves the project folder (it must be a studio project) and the studio home, and loads the
 * settings. Each settings warning (a home-only key in a project file) goes to stderr as one
 * JSON line.
 */
export function projectContext(command: Command): ProjectContext {
  const projectDir = existingProjectDir(command);
  const home = studioHome();
  const { settings, warnings } = loadSettings({ projectDir, home });
  for (const warning of warnings) printJsonError({ warning: warning.message, file: warning.file });
  return { projectDir, home, settings };
}

/**
 * Returns the id of the latest run started in the events, or undefined when there is none.
 */
export function latestRun(events: readonly StudioEvent[]): string | undefined {
  return events.findLast((event) => event.type === 'run.start')?.run;
}

/**
 * Adds the global options `--project <dir>` and `--run <id>` to the program. Every command reads
 * them through this module; a command never declares its own.
 */
export function addGlobalOptions(program: Command): Command {
  return program
    .option('--project <dir>', 'the project folder (default: the current folder)')
    .option('--run <id>', 'the run (default: the latest run started)');
}

const START_HINT = 'start one with mycs run start --title <title> --size <size> --budget <usd>';

/**
 * Picks the run a command reads: `--run <id>`, else the latest `run.start` in the log, else
 * undefined when the project has no run. Fails with a hint on a `--run` id that is not in the log.
 */
export function selectRun(command: Command, events: readonly StudioEvent[]): string | undefined {
  return selectStartedRun(
    command,
    events.filter((e) => e.type === 'run.start').map((e) => e.run),
  );
}

/**
 * Picks the run as `selectRun` does, from the runs the log started (the run of each `run.start`,
 * in log order) instead of the events.
 */
export function selectStartedRun(command: Command, starts: readonly string[]): string | undefined {
  const { run } = command.optsWithGlobals<GlobalOptions>();
  if (run === undefined) return starts.at(-1);
  const started = new Set(starts);
  if (started.has(run)) return run;
  throw new CliError(
    `no run "${run}" in ${projectDirOf(command)}`,
    started.size === 0
      ? START_HINT
      : `use one of ${[...started].join(', ')}, or leave out --run for the latest`,
  );
}

/**
 * Picks the run a command acts on: `--run <id>`, else the latest `run.start` in the log. Fails
 * with a hint when the project has no run, or no run with that id.
 */
export function runContext(command: Command): RunContext {
  const context = projectContext(command);
  const run = selectRun(command, readEvents(context.projectDir));
  if (run === undefined) throw new CliError(`no run in ${context.projectDir}`, START_HINT);
  return { ...context, run };
}

/**
 * Reads the log once and returns the run a command acts on (as `runContext` picks it) with its
 * state. Call it inside `withLogLock` for a read, check and append step, so the check sees the
 * log as it is when the event is written.
 */
export function readRun(
  command: Command,
  context: ProjectContext,
): { context: RunContext; state: RunState } {
  const events = readEvents(context.projectDir);
  const run = selectRun(command, events);
  if (run === undefined) throw new CliError(`no run in ${context.projectDir}`, START_HINT);
  return { context: { ...context, run }, state: fold(events, run) };
}

/**
 * Returns the state of the context's run, folded from the log.
 */
export function runState(context: RunContext): RunState {
  return fold(readEvents(context.projectDir), context.run);
}

/**
 * Returns the event of a write or action result, or throws its refusal (exit 3).
 */
export function unwrap<T extends EventType>(result: WriteResult<T>): EventOf<T> {
  if ('refused' in result) throw new Refusal(result.code, result.message);
  return result.event;
}

/**
 * Appends one event to the project's log through the core writer (`writeEvent`): an
 * agent-authored event that needs the user is refused with exit 3 and `needs_user` before it is
 * written, and the first append of the process starts the event hooks.
 */
export function append<T extends EventType>(
  context: ProjectContext,
  input: EventInputOf<T>,
): EventOf<T> {
  return unwrap(writeEvent(context, input));
}
