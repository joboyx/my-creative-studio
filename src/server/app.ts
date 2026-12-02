import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, extname, join, resolve, sep } from 'node:path';
import { type Context, Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { controlRun } from '../core/actions/control.js';
import { resolveGate } from '../core/actions/gate.js';
import { readAssets, readEvents } from '../core/log.js';
import { GATES } from '../core/rules/gates.js';
import type { EventOf, EventType, StudioEvent } from '../core/schema/event.js';
import type { WriteResult, WriterContext } from '../core/writer.js';
import { fileResponse } from './files.js';
import type { LogLine, LogTail } from './tail.js';

/**
 * The Content-Security-Policy of every response: the page loads only its own scripts, styles,
 * fonts and media, and talks only to this server. Inline styles are allowed for the style
 * attributes React and the UI kit set.
 */
export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self'; connect-src 'self'";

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

const gateBody = z.object({ answer: z.string().min(1), note: z.string().optional() });
const controlBody = z.object({
  action: z.enum(['pause', 'resume', 'stop']),
  reason: z.string().optional(),
});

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
  const { host, origin } = new URL(url);
  const app = new Hono();

  app.use(async (c, next) => {
    await next();
    c.res.headers.set('Content-Security-Policy', CSP);
  });

  /*
   * The browser guard: another web page open in the user's browser can send requests to this
   * server. A request must name this server's own address as its Host (no DNS rebinding), and a
   * POST must come from the page itself as JSON (a cross-site form cannot set that type).
   */
  app.use(async (c, next) => {
    if (c.req.header('host') !== host) {
      return c.json(problem(`this server answers only at ${url}`, `open ${url}`), 403);
    }
    if (c.req.method === 'POST') {
      if (c.req.header('origin') !== origin) {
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
      workflows: {},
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

  const reply = <T extends EventType>(c: Context, result: WriteResult<T>) =>
    'refused' in result ? c.json(result, 409) : c.json({ event: result.event }, 200);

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
    const body = await readBody(c, gateBody, 'send {"answer": "<option>", "note": "<optional>"}');
    if ('problem' in body) return c.json(body.problem, 400);
    const missing = unknownRun(run);
    if (missing !== undefined) return c.json(missing, 400);
    const { answer, note } = body.value;
    return reply(c, resolveGate(options, { run, gate: gate.data, answer, note, by: 'user' }));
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
    return reply(c, controlRun(options, { run, action, reason, by: 'user' }));
  });

  /*
   * Media: only a file that an asset record names, and only inside the project. The record path
   * is written by the agent, so a path that leaves the project (`..` or a symlink) is refused:
   * the real path of the file must be inside the real project folder.
   */
  app.get('/media/*', (c) => {
    const path = decodeURIComponent(new URL(c.req.url).pathname.slice('/media/'.length));
    const notFound = problem(`no asset file "${path}"`, 'use the path of an asset record');
    if (!readAssets(projectDir).some((asset) => asset.path === path)) return c.json(notFound, 404);
    const file = join(projectDir, path);
    if (!existsSync(file)) return c.json(notFound, 404);
    if (!realpathSync(file).startsWith(realpathSync(projectDir) + sep)) {
      return c.json(notFound, 404);
    }
    return fileResponse(file, c.req.header('range'));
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
