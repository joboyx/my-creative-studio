import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { type Context, Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { controlRun } from '../core/actions/control.js';
import { resolveGate } from '../core/actions/gate.js';
import { reuseAsset } from '../core/actions/library.js';
import { addNote } from '../core/actions/note.js';
import { InputError } from '../core/input-error.js';
import { findInstalledFile } from '../core/installed-file.js';
import { projectByKey, projectKey, readLibrary } from '../core/library.js';
import { LogLockError } from '../core/log-lock.js';
import { CSP, FRAME_CSP_BODY } from '../core/page-csp.js';
import { readAssets, readEvents } from '../core/log.js';
import { playablePath } from '../core/playable.js';
import { fold } from '../core/projection.js';
import { GATES } from '../core/rules/gates.js';
import type { EventOf, EventType, StudioEvent } from '../core/schema/event.js';
import { workflowLayouts } from '../core/workflows.js';
import type { WriteResult, WriterContext } from '../core/writer.js';
import { FileHashes, fileResponse, recordedFileResponse } from './files.js';
import { isMotionPreview, motionFrameCsp, motionFrameDocument } from './motion-frame.js';
import type { LogLine, LogTail } from './tail.js';

/**
 * The Content-Security-Policy of every response (see `src/core/page-csp.ts`).
 */
export { CSP };

/**
 * The Content-Security-Policy of an html block frame (`/frame/:run/:block`): inline scripts and
 * scripts from the common public CDNs run, images, fonts and styles load, and no request can
 * send data out (no connect-src, no form-action). The `sandbox` directive gives the frame an opaque
 * origin on every load, also when it is opened in its own tab, so its requests never pass the
 * same-origin guard; only the studio page may frame it.
 */
export const FRAME_CSP = `sandbox allow-scripts; frame-ancestors 'self'; ${FRAME_CSP_BODY}`;

/*
 * The block body as one document whose relative paths resolve against /media/: the base goes
 * into the body's own head, or the body is wrapped in a document that has one.
 */
function frameDocument(body: string): string {
  const base = '<base href="/media/">';
  const head = /<head(\s[^>]*)?>/i.exec(body);
  if (head !== null) {
    const at = head.index + head[0].length;
    return `${body.slice(0, at)}${base}${body.slice(at)}`;
  }
  return `<!doctype html><html><head><meta charset="utf-8">${base}</head><body>${body}</body></html>`;
}

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/*
 * The Host values and origins the guard accepts. A loopback bind answers under every loopback
 * name with the same port (a browser may open 127.0.0.1 as localhost); any other bind (a private
 * network address) only under its own address.
 */
function servedAddresses(url: string): { hosts: Set<string>; origins: Set<string> } {
  const served = new URL(url);
  const names = LOOPBACK.includes(served.hostname) ? LOOPBACK : [served.hostname];
  const urls = names.map((name) => new URL(`http://${name}:${served.port}`));
  return {
    hosts: new Set(urls.map((alias) => alias.host)),
    origins: new Set(urls.map((alias) => alias.origin)),
  };
}

/**
 * How often the event stream sends a comment line to keep the connection open, in milliseconds.
 */
export const HEARTBEAT_MS = 15_000;

/**
 * What the studio page app serves.
 */
export interface AppOptions extends WriterContext {
  /**
   * The origin the server is served at, such as `http://127.0.0.1:4321`.
   */
  url: string;
  /**
   * The folder of the built studio page (`dist/viewer`).
   */
  viewerDir: string;
  /**
   * The CLI version, sent in `/api/bootstrap`.
   */
  version: string;
  /**
   * The tail of the project logs that feeds `/api/stream`.
   */
  tail: LogTail;
}

// `seen` is the id of the last event the page showed (see resolveGate).
const gateBody = z.object({
  answer: z.string().min(1),
  note: z.string().optional(),
  seen: z.string().min(1).optional(),
});
const fraction = z.number().min(0).max(1);
const noteBody = z.object({
  asset: z.string().min(1),
  text: z.string().min(1),
  at_s: z.number().nonnegative().optional(),
  end_s: z.number().nonnegative().optional(),
  region: z.object({ x: fraction, y: fraction, w: fraction, h: fraction }).optional(),
});
const reuseBody = z.object({ project: z.string().min(1), asset: z.string().min(1) });
const controlBody = z.object({
  action: z.enum(['pause', 'resume', 'stop']),
  reason: z.string().optional(),
});

/*
 * The hashes the event log holds for an asset's file and preview, from its first `asset.add`
 * that has them; none in a log from before `asset.add` carried them.
 */
function loggedHashes(
  events: readonly StudioEvent[],
  asset: string,
): { hash?: string; preview?: string } {
  const found: { hash?: string; preview?: string } = {};
  for (const event of events) {
    if (event.type !== 'asset.add') continue;
    const { data } = event as EventOf<'asset.add'>;
    if (data.asset !== asset) continue;
    found.hash ??= data.hash;
    found.preview ??= data.preview_hash;
  }
  return found;
}

function problem(error: string, hint: string): { error: string; hint: string } {
  return { error, hint };
}

/*
 * Reads and checks a JSON body. The body comes from the browser, so it is checked here, where it
 * enters; a bad body is a 400 with the shape the endpoint wants.
 */
async function readBody<T>(
  c: Context,
  schema: z.ZodType<T>,
  hint: string,
): Promise<{ value: T } | { problem: { error: string; hint: string } }> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    return { problem: problem('the body is not valid JSON', hint) };
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    return { problem: problem(z.prettifyError(parsed.error).replaceAll('\n', ' '), hint) };
  }
  return { value: parsed.data };
}

/*
 * The folder that ships with the studio: the one that holds `workflows/`, found from the bundle
 * (dist/mycs.mjs) upward.
 */
function shippedRoot(): string {
  return dirname(findInstalledFile(import.meta.url, 'workflows'));
}

function isRunStart(event: StudioEvent): event is EventOf<'run.start'> {
  return event.type === 'run.start';
}

function toMessage(line: LogLine): { event: string; data: string; id?: string } {
  // Only event lines carry an id, so Last-Event-ID always names an event log line.
  return line.kind === 'event'
    ? { event: 'event', data: line.text, id: String(line.index) }
    : { event: 'asset', data: line.text };
}

/**
 * Makes the studio page app of one project: the page API (`/api/bootstrap`, `/api/stream`, the
 * gate and run control actions), the media files of its assets (`/media/<path>`) and the built
 * page. Page actions go through the same core actions as the CLI, with `by: 'user'`.
 */
export function createApp(options: AppOptions): Hono {
  const { projectDir, url, viewerDir, tail } = options;
  const { hosts, origins } = servedAddresses(url);
  const app = new Hono();

  // A route with its own policy (the html block frame) keeps it.
  app.use(async (c, next) => {
    await next();
    if (!c.res.headers.has('Content-Security-Policy')) {
      c.res.headers.set('Content-Security-Policy', CSP);
    }
  });

  /*
   * The browser guard: another web page open in the user's browser can send requests to this
   * server. A request must name this server's own address as its Host (no DNS rebinding), and a
   * POST must come from the page itself as JSON (a cross-site form cannot set that type). A
   * sandboxed html block frame has an opaque origin, so its POST carries `Origin: null`.
   */
  app.use(async (c, next) => {
    if (!hosts.has(c.req.header('host') ?? '')) {
      return c.json(problem(`this server answers only at ${url}`, `open ${url}`), 403);
    }
    if (c.req.method === 'POST') {
      if (!origins.has(c.req.header('origin') ?? '')) {
        return c.json(problem('the request is not from the studio page', `open ${url}`), 403);
      }
      if (c.req.header('content-type')?.split(';')[0]?.trim() !== 'application/json') {
        return c.json(problem('the body must be JSON', 'send Content-Type: application/json'), 415);
      }
    }
    await next();
  });

  app.get('/api/bootstrap', (c) => {
    const events = readEvents(projectDir);
    return c.json({
      project: { dir: projectDir, name: basename(projectDir) },
      runs: events
        .filter(isRunStart)
        .map((event) => ({ id: event.run, title: event.data.title, started_at: event.at })),
      events,
      assets: readAssets(projectDir),
      workflows: workflowLayouts({ shippedDir: shippedRoot(), home: options.home }),
      version: options.version,
    });
  });

  app.get('/api/stream', (c) => {
    const lastEvent = Number(c.req.header('last-event-id') ?? c.req.query('lastEventId') ?? -1);
    return streamSSE(c, async (stream) => {
      // One write at a time, in order: the lines and the heartbeat share one queue.
      let queue = Promise.resolve();
      const send = (lines: LogLine[]): void => {
        queue = queue.then(async () => {
          for (const line of lines) await stream.writeSSE(toMessage(line));
        });
      };
      const { backlog, unsubscribe } = tail.subscribe(lastEvent, send);
      send(backlog);
      const heartbeat = setInterval(() => {
        queue = queue.then(async () => {
          await stream.write(': heartbeat\n\n');
        });
      }, HEARTBEAT_MS);
      await new Promise<void>((done) => stream.onAbort(done));
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  // A refusal is 409; a log lock that stays busy (another mycs command holds it) is 503.
  const reply = <T extends EventType>(c: Context, action: () => WriteResult<T>) => {
    let result: WriteResult<T>;
    try {
      result = action();
    } catch (error) {
      if (!(error instanceof LogLockError)) throw error;
      return c.json(problem(error.message, 'try again in a few seconds'), 503);
    }
    return 'refused' in result ? c.json(result, 409) : c.json({ event: result.event }, 200);
  };

  const unknownRun = (run: string) =>
    readEvents(projectDir).some((event) => isRunStart(event) && event.run === run)
      ? undefined
      : problem(`no run "${run}" in this project`, 'use a run id from /api/bootstrap');

  app.post('/api/runs/:run/gates/:gate', async (c) => {
    const run = c.req.param('run');
    const gate = z.enum(GATES).safeParse(c.req.param('gate'));
    if (!gate.success) {
      return c.json(
        problem(`"${c.req.param('gate')}" is not a gate`, `use one of: ${GATES.join(', ')}`),
        400,
      );
    }
    const body = await readBody(
      c,
      gateBody,
      'send {"answer": "<option>", "note": "<optional>", "seen": "<id of the last event shown>"}',
    );
    if ('problem' in body) return c.json(body.problem, 400);
    const missing = unknownRun(run);
    if (missing !== undefined) return c.json(missing, 400);
    const { answer, note, seen } = body.value;
    return reply(c, () =>
      resolveGate(options, { run, gate: gate.data, answer, note, seen, by: 'user', via: 'page' }),
    );
  });

  // A review note the user pins on the page; its rules are the CLI's (`addNote`).
  app.post('/api/runs/:run/notes', async (c) => {
    const run = c.req.param('run');
    const body = await readBody(
      c,
      noteBody,
      'send {"asset": "as_...", "text": "<note>", "at_s": <seconds>, "end_s": <optional>, "region": {"x","y","w","h"} <optional>}',
    );
    if ('problem' in body) return c.json(body.problem, 400);
    const missing = unknownRun(run);
    if (missing !== undefined) return c.json(missing, 400);
    return reply(c, () => addNote(options, { run, ...body.value, by: 'user' }));
  });

  app.post('/api/runs/:run/control', async (c) => {
    const run = c.req.param('run');
    const body = await readBody(
      c,
      controlBody,
      'send {"action": "pause" | "resume" | "stop", "reason": "<optional>"}',
    );
    if ('problem' in body) return c.json(body.problem, 400);
    const missing = unknownRun(run);
    if (missing !== undefined) return c.json(missing, 400);
    const { action, reason } = body.value;
    return reply(c, () => controlRun(options, { run, action, reason, by: 'user' }));
  });

  /*
   * The library: the runs of every project the studio home knows and of this project, by
   * project key (an address never names a local folder). `served` is this project's key.
   */
  app.get('/api/library', (c) => {
    const { runs, missing } = readLibrary(options.home, [projectDir]);
    return c.json({ runs, served: projectKey(projectDir), missing: missing.length });
  });

  /*
   * A file of a library run, for its card: only a file that an asset record of a known project
   * names, inside that project (the same rule as /media/).
   */
  app.get('/library/media/:key/*', (c) => {
    const key = c.req.param('key');
    const prefix = `/library/media/${key}/`;
    const path = decodeURIComponent(new URL(c.req.url).pathname.slice(prefix.length));
    const notFound = problem(`no library file "${path}"`, 'use a path from /api/library');
    const dir = projectByKey(options.home, key, [projectDir]);
    if (dir === undefined) return c.json(notFound, 404);
    if (!readAssets(dir).some((asset) => asset.path === path)) return c.json(notFound, 404);
    const file = join(dir, path);
    if (!existsSync(file) || !realpathSync(file).startsWith(realpathSync(dir) + sep)) {
      return c.json(notFound, 404);
    }
    return fileResponse(file, c.req.header('range'));
  });

  // The user reuses a file of a library run in this project's latest run (`reuseAsset`).
  app.post('/api/library/reuse', async (c) => {
    const body = await readBody(c, reuseBody, 'send {"project": "<key>", "asset": "as_..."}');
    if ('problem' in body) return c.json(body.problem, 400);
    const fromDir = projectByKey(options.home, body.value.project, [projectDir]);
    if (fromDir === undefined) {
      return c.json(problem('no known project with that key', 'use a key from /api/library'), 400);
    }
    const run = readEvents(projectDir).findLast(isRunStart)?.run;
    if (run === undefined) {
      return c.json(
        problem('this project has no run to take the file', 'start a run: mycs run start'),
        400,
      );
    }
    let result: ReturnType<typeof reuseAsset>;
    try {
      result = reuseAsset(options, { run, fromDir, asset: body.value.asset, by: 'user' });
    } catch (error) {
      if (error instanceof InputError) return c.json(problem(error.message, error.hint), 400);
      if (error instanceof LogLockError) {
        return c.json(problem(error.message, 'try again in a few seconds'), 503);
      }
      throw error;
    }
    if ('refused' in result) return c.json(result, 409);
    if ('refused' in result.added) return c.json(result.added, 409);
    return c.json({ event: result.added.event, asset: result.record.id, run }, 200);
  });

  /*
   * An html block as its own document, for `<iframe sandbox="allow-scripts" src="/frame/...">`:
   * the latest `doc.put` body of that block, with relative paths resolved against `/media/`. Its
   * own policy lets inline and CDN scripts run but gives it no way to send data (no connect-src),
   * and the sandbox gives it an opaque origin, so the guard refuses its POSTs.
   */
  app.get('/frame/:run/:block', (c) => {
    const doc = fold(readEvents(projectDir), c.req.param('run')).docs[c.req.param('block')];
    if (doc?.block !== 'html' || typeof doc.body !== 'string') {
      return c.json(problem('no html block with that id', 'use the id of an html block'), 404);
    }
    return c.html(frameDocument(doc.body), 200, { 'Content-Security-Policy': FRAME_CSP });
  });

  /*
   * A motion preview as its own document, for `<iframe sandbox="allow-scripts"
   * src="/motion/...">`: the preview bundle of a `motion.preview` asset of the run plays the
   * composition with the props of its record. The agent wrote that code, so it gets the frame
   * policy of `motionFrameCsp`: sandboxed, no eval, no way to send data.
   */
  app.get('/motion/:run/:asset', (c) => {
    const notFound = problem(
      'no motion preview with that id in this run',
      'use the asset_id that mycs run motion.preview printed',
    );
    const state = fold(readEvents(projectDir), c.req.param('run'));
    const record = readAssets(projectDir).find((asset) => asset.id === c.req.param('asset'));
    if (record === undefined || state.assets[record.id] === undefined) {
      return c.json(notFound, 404);
    }
    if (!isMotionPreview(record)) return c.json(notFound, 404);
    const origin = new URL(c.req.url).origin;
    return c.html(motionFrameDocument(record, origin), 200, {
      'Content-Security-Policy': motionFrameCsp(origin),
    });
  });

  /*
   * Media: only a file that an asset record names, and only inside the project. The record path
   * is written by the agent, so a path that leaves the project (`..` or a symlink) is refused:
   * the real path of the file must be inside the real project folder. The page shows the user
   * only the bytes the run recorded: a file whose hash is not the one in the event log gets 409
   * `asset_changed`, and the page says the file changed on disk.
   */
  const hashes = new FileHashes();
  app.get('/media/*', (c) => {
    const path = decodeURIComponent(new URL(c.req.url).pathname.slice('/media/'.length));
    const notFound = problem(`no asset file "${path}"`, 'use the path of an asset record');
    const record = readAssets(projectDir).find((asset) => asset.path === path);
    if (record === undefined) return c.json(notFound, 404);
    // A ProRes intermediate plays as its H.264 preview: browsers other than Safari cannot play it.
    const playable = playablePath(record);
    const file = join(projectDir, playable);
    if (!existsSync(file)) return c.json(notFound, 404);
    if (!realpathSync(file).startsWith(realpathSync(projectDir) + sep)) {
      return c.json(notFound, 404);
    }
    const logged = loggedHashes(readEvents(projectDir), record.id);
    const expected = playable === record.path ? (logged.hash ?? record.hash) : logged.preview;
    // Legacy logs from before `asset.add` carried a preview hash: their previews play unchecked.
    if (expected === undefined) return fileResponse(file, c.req.header('range'));
    const sent = recordedFileResponse(file, expected, c.req.header('range'), hashes);
    if (sent instanceof Response) return sent;
    return c.json(
      {
        ...problem(
          `the file of ${record.id} changed on disk after the run recorded it (its hash is now ${sent.now}, the run recorded ${expected}), so the page does not show it`,
          'the agent puts the recorded file back, or adds the new file as a new asset; do not approve what you cannot see',
        ),
        code: 'asset_changed',
      },
      409,
    );
  });

  // The built page; a path with no file extension is a page route, so it gets index.html.
  app.get('*', (c) => {
    const path = decodeURIComponent(new URL(c.req.url).pathname);
    const file = resolve(viewerDir, `.${path}`);
    const inside = file.startsWith(viewerDir + sep);
    if (inside && existsSync(file) && statSync(file).isFile()) return fileResponse(file, undefined);
    if (!inside && file !== viewerDir) return c.json(problem('not found', `open ${url}`), 404);
    if (extname(path) !== '') return c.json(problem(`no file ${path}`, `open ${url}`), 404);
    return fileResponse(join(viewerDir, 'index.html'), undefined);
  });

  return app;
}
