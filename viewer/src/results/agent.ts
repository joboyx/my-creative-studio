import type { Listening } from '../data/api.js';
import type { RunState, StudioEvent } from '../../../src/core/pure.js';

/**
 * Whether an agent hears the notes of the user, as far as the page can know it.
 *
 * @module
 */

/**
 * How long the last word of an agent counts as a sign that it still works, in minutes, when the
 * studio settings turn the quiet hint off.
 */
export const DEFAULT_QUIET = 15;

/**
 * What the page says about the notes nobody has answered yet:
 *
 * - `has-it`: an agent waits for notes, took this one, or still works on the job;
 * - `with-answer`: an agent waits for the answer to an open question, and gets the notes with it;
 * - `nobody`: no agent is there, so the user has to give the job to one;
 * - `stopped`: the run was stopped, and a stop is final.
 */
export type NoteReach = 'has-it' | 'with-answer' | 'nobody' | 'stopped';

/**
 * Tells who hears the notes `open` (their ids). `listening` is what the page server knows of
 * waiting agents. Null while there is nothing to say: no open note, or no answer of the server yet.
 */
export function noteReach(input: {
  state: RunState;
  events: readonly StudioEvent[];
  open: readonly string[];
  listening: Listening | null;
  now: number;
  quietMinutes: number;
}): NoteReach | null {
  const { state, events, open, listening, now } = input;
  if (open.length === 0) return null;
  if (state.stopped) return 'stopped';
  if (listening === null) return null;
  const limitMs = (input.quietMinutes || DEFAULT_QUIET) * 60_000;
  const word = state.ended ? undefined : events.findLast((event) => event.by === 'agent');
  // An agent that ended the job is gone: only what it did since the job opened again counts.
  const works =
    word !== undefined &&
    word.at > (state.reopened?.at ?? '') &&
    now - Date.parse(word.at) < limitMs;
  const heard =
    listening.listening ||
    open.every((note) => listening.handed.includes(note)) ||
    Object.keys(state.work).length > 0 ||
    works;
  if (!heard) return 'nobody';
  return state.openGates.length > 0 ? 'with-answer' : 'has-it';
}

/**
 * The line the user pastes to an agent: the project folder, the job and what to do.
 */
export function handOverText(project: string, run: string, title: string | null): string {
  const job = title === null ? `run ${run}` : `“${title}” (run ${run})`;
  return `In the folder ${project}, the my-creative-studio job ${job} has a new note from me. Run "mycs wait --run ${run}" there, make the change and answer the note.`;
}
