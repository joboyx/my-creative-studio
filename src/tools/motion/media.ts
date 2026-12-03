import { existsSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, sep } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebStream } from 'node:stream/web';
import { readAssets } from '../../core/index.js';
import { fileResponse } from '../../server/files.js';

/**
 * The environment variable that tells motion code where the project's files are served:
 * `src/media.ts` of a motion project reads `process.env.MYCS_MEDIA_BASE` and adds a project
 * path, such as `sources/talk.mp4`. The live preview gets `/media/` (the studio page server);
 * a render gets the URL of the media server below.
 */
export const MEDIA_BASE_ENV = 'MYCS_MEDIA_BASE';

/**
 * The media base of the live preview: the studio server's `/media/`, which the preview frame's
 * policy allows.
 */
export const PREVIEW_MEDIA_BASE = '/media/';

/**
 * Serves the files of the project's asset records on 127.0.0.1 while a render runs, the same
 * files and byte ranges as the studio page's `/media/` (a file no asset record names, or one
 * that leaves the project, is 404). Remotion's headless browser loads a video or an image of
 * the composition from it. Returns the base URL and a stop function.
 */
export async function serveProjectMedia(
  projectDir: string,
): Promise<{ base: string; stop: () => Promise<void> }> {
  const root = realpathSync(projectDir);
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname.slice(1));
    const file = join(projectDir, path);
    const known = readAssets(projectDir).some((asset) => asset.path === path);
    if (!known || !existsSync(file) || !realpathSync(file).startsWith(root + sep)) {
      response.writeHead(404).end();
      return;
    }
    const sent = fileResponse(file, request.headers.range);
    response.writeHead(sent.status, Object.fromEntries(sent.headers));
    if (request.method === 'HEAD' || sent.body === null) response.end();
    else Readable.fromWeb(sent.body as WebStream).pipe(response);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}/`,
    stop: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        // The headless browser keeps its connections open; close them, or close never ends.
        server.closeAllConnections();
      }),
  };
}
