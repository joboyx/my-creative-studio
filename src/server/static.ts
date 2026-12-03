import { existsSync, statSync } from 'node:fs';
import type { Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve, sep } from 'node:path';
import { createAdaptorServer } from '@hono/node-server';
import { Hono } from 'hono';
import { CSP } from '../core/page-csp.js';
import { fileResponse } from './files.js';

/**
 * Makes the app that serves one snapshot folder and nothing else: GET and HEAD of its files, with
 * the page CSP. There is no API, no event stream and no POST route, so what a tunnel exposes is
 * the read-only snapshot only.
 */
export function createStaticApp(root: string): Hono {
  const base = resolve(root);
  const app = new Hono();
  app.use(async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      return c.text('read-only snapshot', 405, { Allow: 'GET, HEAD' });
    }
    await next();
    c.res.headers.set('Content-Security-Policy', CSP);
    c.res.headers.set('Referrer-Policy', 'no-referrer');
    c.res.headers.set('X-Robots-Tag', 'noindex');
  });
  app.get('*', (c) => {
    const path = decodeURIComponent(new URL(c.req.url).pathname);
    const file = resolve(base, `.${path.endsWith('/') ? `${path}index.html` : path}`);
    if (!file.startsWith(base + sep) || !existsSync(file) || !statSync(file).isFile()) {
      return c.text('not found', 404);
    }
    const response = fileResponse(file, c.req.header('range'));
    // run.json, index.html and the frames change; the files named by their content do not.
    const fixed = /\/(assets|media)\//.test(file.slice(base.length).split(sep).join('/'));
    response.headers.set(
      'Cache-Control',
      fixed ? 'public, max-age=31536000, immutable' : 'no-cache',
    );
    return response;
  });
  return app;
}

/**
 * Serves a snapshot folder on a local address. Returns the URL and a function that stops it.
 */
export async function serveStatic(
  root: string,
  host = '127.0.0.1',
  port = 0,
): Promise<{ url: string; port: number; stop(): void }> {
  const app = createStaticApp(root);
  const server = createAdaptorServer({ fetch: app.fetch }) as HttpServer;
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => done());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://${host}:${address.port}`,
    port: address.port,
    // A page that polls holds keep-alive connections, which would keep the process alive.
    stop: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
