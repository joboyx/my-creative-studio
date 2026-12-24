import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { ownerEnded, processOwner } from './process-owner.js';
import { STUDIO_DIR } from './project-folder.js';

/**
 * Who listens to a run. Each running `mycs wait` keeps one small file in the project while it
 * waits, so the page server can say whether an agent hears the user. It is a fact about processes
 * on this machine, not about the job, so it is no event.
 *
 * @module
 */

/**
 * The folder of the listener files, relative to the project folder.
 */
export const LISTENERS_DIR = join(STUDIO_DIR, 'listeners');

/**
 * How long the notes a wait gave to its agent count as heard, in milliseconds. By then the agent
 * has started work or answered, which the page reads from the log; one that did neither is gone.
 */
export const HANDED_MS = 10 * 60_000;

/*
 * One listener file. A live wait has its process in `owner` and runs until `until` at the latest.
 * A wait that ended with notes leaves them in `handed` instead, for `HANDED_MS`.
 */
const listener = z.object({
  run: z.string(),
  until: z.number(),
  owner: z.object({ pid: z.number(), host: z.string() }).optional(),
  handed: z.array(z.string()).default([]),
});

type Listener = z.infer<typeof listener>;

/**
 * Who hears the notes of a run.
 */
export interface Listening {
  /**
   * True while a `mycs wait` of the run is running.
   */
  listening: boolean;
  /**
   * The ids of the notes a wait gave to its agent a short time ago.
   */
  handed: string[];
}

/**
 * A wait that is known to the page server until it ends.
 */
export interface ListenerRecord {
  /**
   * Ends the record. With `notes`, the ids of the notes the wait gives to its agent, it says for a
   * while that an agent has them.
   */
  end(notes?: readonly string[]): void;
}

/*
 * Reads one listener file; null when its wait ended between the listing and the read, or when the
 * file was cut short by a kill.
 */
function readListener(file: string): Listener | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  try {
    return listener.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

function counts(entry: Listener, now: number): boolean {
  return entry.until > now && (entry.owner === undefined || !ownerEnded(entry.owner));
}

function listenerFiles(projectDir: string): string[] {
  const dir = join(projectDir, LISTENERS_DIR);
  try {
    return readdirSync(dir).map((name) => join(dir, name));
  } catch (error) {
    // No wait has run in this project yet.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/**
 * Records that this process listens to a run until `until` (ms since the epoch) at the latest. It
 * first removes the files of waits that were killed.
 */
export function startListening(projectDir: string, run: string, until: number): ListenerRecord {
  for (const file of listenerFiles(projectDir)) {
    const entry = readListener(file);
    if (entry === null || !counts(entry, Date.now())) rmSync(file, { force: true });
  }
  mkdirSync(join(projectDir, LISTENERS_DIR), { recursive: true });
  const owner = processOwner();
  const file = join(projectDir, LISTENERS_DIR, `${owner.host}-${owner.pid}.json`);
  const write = (entry: Listener) => writeFileSync(file, `${JSON.stringify(entry)}\n`);
  write({ run, until, owner, handed: [] });
  return {
    end: (notes = []) => {
      if (notes.length === 0) rmSync(file, { force: true });
      else write({ run, until: Date.now() + HANDED_MS, handed: [...notes] });
    },
  };
}

/**
 * Who hears the notes of a run now (see `Listening`).
 */
export function listeningTo(projectDir: string, run: string): Listening {
  const now = Date.now();
  const entries = listenerFiles(projectDir)
    .map(readListener)
    .filter((entry) => entry !== null)
    .filter((entry) => entry.run === run && counts(entry, now));
  return {
    listening: entries.some((entry) => entry.owner !== undefined),
    handed: entries.flatMap((entry) => entry.handed),
  };
}
