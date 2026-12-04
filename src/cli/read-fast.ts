import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readRunState } from '../core/fold-cache.js';
import { STUDIO_DIR } from '../core/project-folder.js';
import { CRAFT_KINDS, type CraftKind } from '../core/schema/craft.js';
import { studioHome } from '../core/settings/home.js';
import { loadSettings } from '../core/settings/load.js';
import { craftLibrary, printCraftList } from './craft-list.js';
import { plainCall } from './fast-args.js';
import { printLearnList } from './learn-list.js';
import { printLibraryList } from './library-list.js';
import { printNoteList } from './note-list.js';

/*
 * The plain read-only list commands (`note list`, `learn list`, `craft list`, `library list`)
 * print little, but the full CLI loads every command, schema and tool entry before it reads
 * anything, which is most of their time. Their plain forms run from a small bundle of their own
 * (dist/mycs-read.mjs, which dist/mycs.mjs tries first when a call names `list`), with the same
 * output code as the commands. Anything else (help, a filter the fast path does not read, an
 * option value the command would refuse, any error) goes to the full CLI, which gives the same
 * answer or the error of the CLI contract. Nothing is printed before the answer is known, so a
 * call the fast path gives up on prints nothing twice.
 */

const KINDS = Object.keys(CRAFT_KINDS) as CraftKind[];

/**
 * The project folder of a call: `--project`, else the current folder.
 */
function projectOf(project: string | undefined): string {
  return resolve(project ?? process.cwd());
}

function isStudioProject(dir: string): boolean {
  return existsSync(join(dir, STUDIO_DIR));
}

/**
 * `mycs note list [--open] [--deliverable <name>] [--json]`, read with the fold cache.
 */
function noteList(args: readonly string[], build: string): boolean {
  const call = plainCall(args, {
    words: ['note', 'list'],
    flags: ['--json', '--open'],
    values: ['--deliverable'],
  });
  if (call === null) return false;
  const projectDir = projectOf(call.project);
  if (!isStudioProject(projectDir)) return false;
  const { run, state } = readRunState(projectDir, build, (starts) => {
    if (call.run === undefined) return starts.at(-1);
    if (starts.includes(call.run)) return call.run;
    throw new Error(`no run ${call.run}`);
  });
  // No run yet is the full CLI's error to report.
  if (run === undefined) return false;
  const deliverable = call.values.get('--deliverable');
  printNoteList(state, run, {
    open: call.flags.has('--open'),
    json: call.flags.has('--json'),
    ...(deliverable === undefined ? {} : { deliverable }),
  });
  return true;
}

/**
 * `mycs learn list [--layer project|home] [--json]`.
 */
function learnList(args: readonly string[]): boolean {
  const call = plainCall(args, {
    words: ['learn', 'list'],
    flags: ['--json'],
    values: ['--layer'],
  });
  if (call === null) return false;
  const layer = call.values.get('--layer');
  if (layer !== undefined && layer !== 'project' && layer !== 'home') return false;
  const projectDir = projectOf(call.project);
  if (!isStudioProject(projectDir)) return false;
  const home = studioHome();
  const { settings, warnings } = loadSettings({ projectDir, home });
  // The full CLI prints the settings warnings first.
  if (warnings.length > 0) return false;
  printLearnList({ projectDir, home }, settings.share?.private_terms ?? [], {
    json: call.flags.has('--json'),
    ...(layer === undefined ? {} : { layer }),
  });
  return true;
}

/**
 * `mycs craft list [--kind <kind>] [--json]`.
 */
function craftList(args: readonly string[]): boolean {
  const call = plainCall(args, { words: ['craft', 'list'], flags: ['--json'], values: ['--kind'] });
  if (call === null) return false;
  const kind = call.values.get('--kind');
  if (kind !== undefined && !KINDS.includes(kind as CraftKind)) return false;
  const home = studioHome();
  printCraftList(craftLibrary(projectOf(call.project), home), home, {
    json: call.flags.has('--json'),
    ...(kind === undefined ? {} : { kind: kind as CraftKind }),
  });
  return true;
}

/**
 * `mycs library list [--json]`, with no filter.
 */
function libraryList(args: readonly string[]): boolean {
  const call = plainCall(args, { words: ['library', 'list'], flags: ['--json'], values: [] });
  if (call === null) return false;
  printLibraryList(studioHome(), projectOf(call.project), {}, call.flags.has('--json'));
  return true;
}

/**
 * Answers a plain read-only list call and returns true, or returns false and prints nothing, so
 * the full CLI handles the call. `build` names the CLI build for the fold cache.
 */
export function answerRead(args: readonly string[], build: string): boolean {
  try {
    return noteList(args, build) || learnList(args) || craftList(args) || libraryList(args);
  } catch {
    // The full CLI runs the call again and reports the error as its contract says.
    return false;
  }
}
