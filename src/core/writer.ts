import { startHooks } from './hooks/index.js';
import { type EventInput, type EventInputOf, appendEvent, readEvents } from './log.js';
import { fold } from './projection.js';
import { AUTHORITY_TYPES, checkAuthority } from './rules/authority.js';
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
 * Appends one event to the project's log. An agent-authored event that needs the user (see
 * `checkAuthority`) is refused with `needs_user` before it is written. The first write of the
 * process starts the event hooks of the home settings, so every event this process writes can
 * fire a hook.
 */
export function writeEvent<T extends EventType>(
  context: WriterContext,
  input: EventInputOf<T>,
): WriteResult<T> {
  const event = input as EventInput;
  if (event.by === 'agent' && AUTHORITY_TYPES.has(event.type)) {
    const decision = checkAuthority(fold(readEvents(context.projectDir), event.run), event);
    if (!decision.ok) return refused(decision.code, decision.message);
  }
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
