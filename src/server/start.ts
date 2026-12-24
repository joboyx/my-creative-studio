import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createAdaptorServer } from '@hono/node-server';
import { STUDIO_DIR } from '../core/project-folder.js';
import type { WriterContext } from '../core/writer.js';
import { createApp } from './app.js';
import { LogTail } from './tail.js';
import { watchWork } from './work-watch.js';

/**
 * The record of the running page server of a project, relative to the project folder.
 */
export const SERVE_FILE = join(STUDIO_DIR, 'serve.json');

/**
 * The content of `serve.json`.
 */
export interface ServeRecord {
  /**
   * The origin the server answers at.
   */
  url: string;
  /**
   * The process id of the server.
   */
  pid: number;
  /**
   * When the server started, as an ISO time.
   */
  started_at: string;
}

/**
 * What `startServer` needs.
 */
export interface StartOptions extends WriterContext {
  /**
   * The address to listen on, such as `127.0.0.1` or a private network address.
   */
  host: string;
  /**
   * The port; 0 picks a free port.
   */
  port: number;
  /**
   * The folder of the built studio page.
   */
  viewerDir: string;
  /**
   * The CLI version.
   */
  version: string;
}

/**
 * Returns the URL of the page server recorded in the project's `serve.json` when that server
 * still answers for this project, else undefined. A record left by a server that is gone (a
 * crash, a reboot) does not count.
 */
export async function runningServer(projectDir: string): Promise<string | undefined> {
  const file = join(projectDir, SERVE_FILE);
  if (!existsSync(file)) return undefined;
  const { url } = JSON.parse(readFileSync(file, 'utf8')) as ServeRecord;
  try {
    const response = await fetch(new URL('/api/bootstrap', url), {
      signal: AbortSignal.timeout(1000),
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as { project?: { dir?: string } };
    return body.project?.dir === projectDir ? url : undefined;
  } catch {
    // Nothing answers at the recorded URL: the recorded server is gone, so a new one starts.
    return undefined;
  }
}

/**
 * Starts the page server of one project, follows its logs, closes work whose process died
 * (`watchWork`) and writes `serve.json`. Returns the URL and a function that stops the server and
 * removes `serve.json`.
 */
export async function startServer(options: StartOptions): Promise<{ url: string; stop(): void }> {
  // The app needs the served origin, which is known only after listen picks the port; no request
  // can arrive before listen, so the handler is set before the first one.
  let handle: (request: Request) => Response | Promise<Response> = () =>
    new Response(null, { status: 503 });
  const server = createAdaptorServer({ fetch: (request: Request) => handle(request) });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(options.port, options.host, () => done());
  });
  const { port } = server.address() as AddressInfo;
  const host = options.host.includes(':') ? `[${options.host}]` : options.host;
  const url = new URL(`http://${host}:${port}`).origin;
  const tail = new LogTail(options.projectDir);
  const app = createApp({ ...options, url, tail });
  handle = (request) => app.fetch(request);
  tail.start();
  const stopWatch = watchWork(options, tail);
  const file = join(options.projectDir, SERVE_FILE);
  const record: ServeRecord = { url, pid: process.pid, started_at: new Date().toISOString() };
  writeFileSync(file, `${JSON.stringify(record)}\n`);
  return {
    url,
    stop: () => {
      rmSync(file, { force: true });
      stopWatch();
      tail.stop();
      server.close();
    },
  };
}
