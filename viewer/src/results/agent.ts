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
 * - `has-it`: an agent waits for notes now, or a wait gave it these;
 * - `with-answer`: an agent waits for the answer to an open question, and gets the notes with it;
 * - `with-resume`: an agent waits for the user to resume the paused job, and gets the notes then;
 * - `working`: no agent waits, but one still works on the job and reads the notes at its next step;
 * - `nobody`: no agent is there, so the user has to give the job to one;
 * - `stopped`: the run was stopped, and a stop is final.
 */
export type NoteReach = 'has-it' | 'with-answer' | 'with-resume' | 'working' | 'nobody' | 'stopped';

/*
 * Tells whether an event is a step of an agent. A tool run is one, which the studio writes down; the
 * end of work whose process was killed is not, since the page server finds that itself.
 */
function isAgentStep(event: StudioEvent): boolean {
  if (event.by === 'agent' || event.type === 'work.start') return true;
  return event.type === 'work.end' && (event.data as { outcome?: unknown }).outcome !== 'lost';
}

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
  const word = state.ended ? undefined : events.findLast(isAgentStep);
  // An agent that ended the job is gone: only what it did since the job opened again counts.
  const works =
    Object.keys(state.work).length > 0 ||
    (word !== undefined &&
      word.at > (state.reopened?.at ?? '') &&
      now - Date.parse(word.at) < limitMs);
  if (open.every((note) => listening.handed.includes(note))) return 'has-it';
  if (!listening.listening && !works) return 'nobody';
  if (state.openGates.length > 0) return 'with-answer';
  if (!listening.listening) return 'working';
  // On a paused job a wait returns only when the user resumes it.
  return state.paused ? 'with-resume' : 'has-it';
}

/**
 * The line the user pastes to an agent: the project folder, the job and what to do.
 */
export function handOverText(project: string, run: string, title: string | null): string {
  const job = title === null ? `run ${run}` : `“${title}” (run ${run})`;
  return `In the folder ${project}, the my-creative-studio job ${job} has a new note from me. Run "mycs wait --run ${run}" there, make the change and answer the note, with --run ${run} on every mycs command.`;
}
