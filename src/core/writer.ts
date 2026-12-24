import { startHooks } from './hooks/index.js';
import { type EventInput, type EventInputOf, appendEvent, readEvents } from './log.js';
import { fold } from './projection.js';
import { AUTHORITY_TYPES, checkAuthority } from './rules/authority.js';
import { HOLD_TYPES, checkEventHold } from './rules/gate-hold.js';
import { checkNothingShown } from './rules/nothing-shown.js';
import { STOPPED_TYPES, checkStoppedRun } from './rules/stops.js';
import type { EventOf, EventType } from './schema/event.js';
import type { LoadedSettings } from './settings/schema.js';

/**
 * The one writer of user and agent actions.
 *
 * Every caller that writes an event for a person or the agent (the CLI commands, the studio page
 * server) goes through `writeEvent`, so the authority rule and the event hooks cannot be
 * bypassed. Actions that read, check and append (`src/core/actions/`) also hold the log lock.
 *
 * @module
 */

/**
 * What the writer needs: the project folder, the studio home folder and the loaded settings.
 */
export interface WriterContext {
  /**
   * The absolute project folder.
   */
  projectDir: string;
  /**
   * The studio home folder: the working folder of every hook.
   */
  home: string;
  /**
   * The merged settings; the hooks come from the home settings only.
   */
  settings: LoadedSettings;
}

/**
 * A studio rule refused the action. The message names the step that unblocks it.
 */
export interface Refused {
  /**
   * Always true; tells a refusal from a written event.
   */
  refused: true;
  /**
   * The rule code, for code that branches on it (for example `needs_user`).
   */
  code: string;
  /**
   * What was refused and the step that unblocks it.
   */
  message: string;
}

/**
 * The result of a write: the event as written, or a refusal.
 */
export type WriteResult<T extends EventType> = { ok: true; event: EventOf<T> } | Refused;

/**
 * Makes a refusal result.
 */
export function refused(code: string, message: string): Refused {
  return { refused: true, code, message };
}

let hooksStarted = false;

/**
 * Returns the refusal the writer would give an event, or null when it may be written: a resume or a
 * gate on a stopped run (see `checkStoppedRun`) is refused with `run_stopped`, an agent-authored
 * event that needs the user (see `checkAuthority`) is refused with `needs_user`, an event that
 * moves the run on while the user paused it or a gate waits for the user (see `checkEventHold`)
 * with `run_paused` or `gate_open`, and a later stage while nothing from the current one can be
 * seen on the page (see `checkNothingShown`) with `nothing_shown`. A step that copies a file before
 * its event (`addAsset`, `addVersion`) calls it first, so a refusal leaves no file behind.
 */
export function checkWrite(context: WriterContext, input: EventInput): Refused | null {
  const authority = input.by === 'agent' && AUTHORITY_TYPES.has(input.type);
  if (!authority && !HOLD_TYPES.has(input.type) && !STOPPED_TYPES.has(input.type)) return null;
  const state = fold(readEvents(context.projectDir), input.run);
  // A stopped run is named first: no answer or other step brings it back.
  const stopped = checkStoppedRun(state, input);
  if (!stopped.ok) return refused(stopped.code, stopped.message);
  if (authority) {
    const decision = checkAuthority(state, input);
    if (!decision.ok) return refused(decision.code, decision.message);
  }
  // `stage.enter`, the one event the last rule can refuse, is also one that can be held.
  for (const decision of [checkEventHold(state, input), checkNothingShown(state, input)]) {
    if (!decision.ok) return refused(decision.code, decision.message);
  }
  return null;
}

/**
 * Appends one event to the project's log, unless `checkWrite` refuses it. The first write of the
 * process starts the event hooks of the home settings, so every event this process writes can
 * fire a hook.
 */
export function writeEvent<T extends EventType>(
  context: WriterContext,
  input: EventInputOf<T>,
): WriteResult<T> {
  const refusal = checkWrite(context, input as EventInput);
  if (refusal !== null) return refusal;
  if (!hooksStarted) {
    hooksStarted = true;
    startHooks({
      projectDir: context.projectDir,
      home: context.home,
      settings: context.settings,
      entry: process.argv[1],
    });
  }
  return { ok: true, event: appendEvent(context.projectDir, input) };
}
