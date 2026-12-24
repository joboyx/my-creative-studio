import { z } from 'zod';
import {
  type AssetRecord,
  type LibraryRun,
  type StudioEvent,
  type WrapReport,
  assetRecord,
  envelope,
  isEventType,
  knownEvent,
} from '../../../src/core/pure.js';

/**
 * What `GET /api/bootstrap` returns, as the page reads it. The page derives the run list from the
 * events (title and state come from the fold), so it does not read `runs`.
 */
export interface Bootstrap {
  /**
   * The project: its folder name, shown in the top bar, and its folder path, which keys what the
   * page remembers per project.
   */
  project: { name: string; dir: string };
  /**
   * Every event of the project, oldest first.
   */
  events: StudioEvent[];
  /**
   * Every asset record of the project, oldest first.
   */
  assets: AssetRecord[];
  /**
   * The page layout of each workflow, by workflow name.
   */
  workflows: Record<string, { layout?: string }>;
  /**
   * The studio version that serves the page.
   */
  version: string;
  /**
   * The minutes with nothing new after which the page says so; 0 never. A snapshot has none.
   */
  quiet_minutes?: number;
  /**
   * Set only in a snapshot's `run.json`: when it was made, whether it keeps the internals, and
   * the assets whose file it leaves out (`left_out`, the sources). The live server never sends it.
   */
  snapshot?: { run: string; at: string; internals: boolean; left_out: string[] };
  /**
   * Set only in a snapshot's `run.json`: the wrap report of its run, computed from the full logs
   * when the snapshot was made.
   */
  wrap?: WrapReport;
}

const bootstrapWire = z.object({
  project: z.object({ name: z.string(), dir: z.string() }),
  events: z.array(z.unknown()),
  assets: z.array(z.unknown()),
  workflows: z.record(z.string(), z.object({ layout: z.string().optional() }).loose()),
  version: z.string(),
  quiet_minutes: z.number().optional(),
  snapshot: z
    .object({
      run: z.string(),
      at: z.string(),
      internals: z.boolean(),
      left_out: z.array(z.string()).default([]),
    })
    .optional(),
  // Made by the same studio version as the snapshot's page, so it is read as it is.
  wrap: z.object({ run: z.string() }).loose().optional(),
});

/**
 * Reads one event from the wire: a known type is checked against its data schema, an unknown type
 * only against the envelope, so an older page keeps the events of a newer studio.
 */
export function parseEvent(raw: unknown): StudioEvent {
  const head = envelope.parse(raw);
  return isEventType(head.type) ? knownEvent.parse(raw) : head;
}

/**
 * Reads one asset record from the wire.
 */
export function parseAsset(raw: unknown): AssetRecord {
  return assetRecord.parse(raw);
}

/**
 * Reads the bootstrap body.
 */
export function parseBootstrap(raw: unknown): Bootstrap {
  const wire = bootstrapWire.parse(raw);
  return {
    project: wire.project,
    events: wire.events.map(parseEvent),
    assets: wire.assets.map(parseAsset),
    workflows: wire.workflows,
    version: wire.version,
    ...(wire.quiet_minutes === undefined ? {} : { quiet_minutes: wire.quiet_minutes }),
    ...(wire.snapshot === undefined ? {} : { snapshot: wire.snapshot }),
    ...(wire.wrap === undefined ? {} : { wrap: wire.wrap as unknown as WrapReport }),
  };
}

/**
 * A failed request, with the text the page shows and the step that fixes it, when known.
 */
export class ApiError extends Error {
  /**
   * The step that fixes it, from the server's `hint`.
   */
  readonly hint: string | undefined;

  /**
   * Makes an error with a message and an optional hint.
   */
  constructor(message: string, hint?: string) {
    super(message);
    this.name = 'ApiError';
    this.hint = hint;
  }
}

/**
 * Loads the project: `GET /api/bootstrap`. The server serves the page at its root.
 */
export async function fetchBootstrap(): Promise<Bootstrap> {
  const response = await fetch('/api/bootstrap', { headers: { accept: 'application/json' } });
  if (!response.ok) throw await apiError(response);
  return parseBootstrap(await response.json());
}

/**
 * The result of a page action: the event the server wrote, a studio rule refusal (409) with the
 * message that names the unblock step, or an error with its hint. `retry` is true when the
 * server was busy (503: another writer held the log lock), so the same request can go again.
 */
export type ActionResult =
  | { kind: 'done'; event: unknown }
  | { kind: 'refused'; code: string; message: string }
  | { kind: 'error'; message: string; hint?: string; retry: boolean };

const refusalWire = z.object({ code: z.string(), message: z.string() });
const errorWire = z.object({ error: z.string(), hint: z.string().optional() });

/**
 * Answers an open gate as the user: `POST /api/runs/:run/gates/:gate {answer, note?, seen?}`.
 * `seen` is the id of the last event of the run the page showed; the server refuses a pass of
 * the final gate with `gate_changed` when what ships changed after it.
 */
export function postGateAnswer(
  run: string,
  gate: string,
  answer: string,
  note?: string,
  seen?: string,
): Promise<ActionResult> {
  const body = {
    answer,
    ...(note === undefined ? {} : { note }),
    ...(seen === undefined ? {} : { seen }),
  };
  return postAction(`/api/runs/${encodeURIComponent(run)}/gates/${encodeURIComponent(gate)}`, body);
}

/**
 * The run controls the page offers.
 */
export type ControlAction = 'pause' | 'resume' | 'stop';

/**
 * Pauses, resumes or stops a run as the user: `POST /api/runs/:run/control {action, reason?}`.
 */
export function postControl(run: string, action: ControlAction): Promise<ActionResult> {
  return postAction(`/api/runs/${encodeURIComponent(run)}/control`, { action });
}

/**
 * A review note the user pins on the page: the asset (a version), the text, and where it sits.
 */
export interface NotePinBody {
  /**
   * The asset the note is pinned to.
   */
  asset: string;
  /**
   * The note text.
   */
  text: string;
  /**
   * The time in seconds.
   */
  at_s?: number;
  /**
   * The end of a time range in seconds.
   */
  end_s?: number;
  /**
   * The region of the frame, in fractions of its size.
   */
  region?: { x: number; y: number; w: number; h: number };
}

/**
 * Pins a review note as the user: `POST /api/runs/:run/notes`.
 */
export function postNote(run: string, body: NotePinBody): Promise<ActionResult> {
  return postAction(`/api/runs/${encodeURIComponent(run)}/notes`, body);
}

/**
 * Who hears the notes of a run: whether a `mycs wait` runs for it, and the notes one gave to its
 * agent a short time ago.
 */
export interface Listening {
  /**
   * True while a wait of the run is running.
   */
  listening: boolean;
  /**
   * The ids of the notes an agent took.
   */
  handed: string[];
}

const listeningWire = z.object({ listening: z.boolean(), handed: z.array(z.string()) });

/**
 * Asks who hears the notes of a run: `GET /api/runs/:run/listening`.
 */
export async function fetchListening(run: string): Promise<Listening> {
  const response = await fetch(`/api/runs/${encodeURIComponent(run)}/listening`);
  if (!response.ok) throw await apiError(response);
  return listeningWire.parse(await response.json());
}

/**
 * What `GET /api/library` returns: the runs of every project the studio home knows, the key of
 * the project this server serves, and how many known folders are gone.
 */
export interface LibraryData {
  /**
   * The runs, newest first per project.
   */
  runs: LibraryRun[];
  /**
   * The project key of the served project.
   */
  served: string;
  /**
   * The known project folders that are no longer studio projects.
   */
  missing: number;
}

const libraryWire = z.object({
  runs: z.array(
    z.object({ run: z.string(), project: z.object({ key: z.string(), name: z.string() }) }).loose(),
  ),
  served: z.string(),
  missing: z.number(),
});

/**
 * Loads the library: `GET /api/library`. The server computes it with the same core code as
 * `mycs library list`, so its shape is read as it is.
 */
export async function fetchLibrary(): Promise<LibraryData> {
  const response = await fetch('/api/library', { headers: { accept: 'application/json' } });
  if (!response.ok) throw await apiError(response);
  const wire = libraryWire.parse(await response.json());
  return { ...wire, runs: wire.runs as unknown as LibraryRun[] };
}

/**
 * The address of a library file for its card: `/library/media/<project key>/<path>`.
 */
export function libraryMediaUrl(project: string, path: string): string {
  return `/library/media/${encodeURIComponent(project)}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * Reuses a file of a library run in the served project's latest run, as the user:
 * `POST /api/library/reuse {project, asset}`.
 */
export function postReuse(project: string, asset: string): Promise<ActionResult> {
  return postAction('/api/library/reuse', { project, asset });
}

async function postAction(url: string, body: unknown): Promise<ActionResult> {
  // The server accepts a POST only as JSON from its own origin (the browser sets Origin).
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.ok) {
    const { event } = z.object({ event: z.unknown() }).parse(await response.json());
    return { kind: 'done', event };
  }
  if (response.status === 409) {
    const refusal = refusalWire.parse(await response.json());
    return { kind: 'refused', code: refusal.code, message: refusal.message };
  }
  const error = await apiError(response);
  const retry = response.status === 503;
  return error.hint === undefined
    ? { kind: 'error', message: error.message, retry }
    : { kind: 'error', message: error.message, hint: error.hint, retry };
}

async function apiError(response: Response): Promise<ApiError> {
  const parsed = errorWire.safeParse(await response.json().catch(() => null));
  if (parsed.success) return new ApiError(parsed.data.error, parsed.data.hint);
  return new ApiError(`The studio server answered ${response.status} ${response.statusText}`);
}
