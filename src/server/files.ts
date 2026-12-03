import { createReadStream, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { contentTypeOf } from '../core/content-type.js';

export { contentTypeOf };

/*
 * Reads one `Range: bytes=...` header. Returns undefined when the header is not one byte range
 * (the whole file is sent, as HTTP allows), and 'unsatisfiable' when the range is outside the file.
 */
function parseRange(
  header: string,
  size: number,
): { start: number; end: number } | 'unsatisfiable' | undefined {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return undefined;
  const [, first, last] = match;
  if (first === '' && last === '') return undefined;
  // `bytes=-N` asks for the last N bytes; `bytes=N-` for everything from N.
  const start = first === '' ? Math.max(0, size - Number(last)) : Number(first);
  const end = first === '' || last === '' ? size - 1 : Math.min(Number(last), size - 1);
  if (start > end || start >= size) return 'unsatisfiable';
  return { start, end };
}

/**
 * Returns a response with the bytes of a file. With a `Range` header of one byte range it sends
 * that part with status 206 and `Content-Range`, so a video can seek; a range outside the file
 * gets 416.
 */
export function fileResponse(path: string, range: string | undefined): Response {
  const size = statSync(path).size;
  const headers = new Headers({ 'Content-Type': contentTypeOf(path), 'Accept-Ranges': 'bytes' });
  const wanted = range === undefined ? undefined : parseRange(range, size);
  if (wanted === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const { start, end } = wanted ?? { start: 0, end: size - 1 };
  headers.set('Content-Length', String(end - start + 1));
  if (wanted !== undefined) headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream;
  return new Response(body, { status: wanted === undefined ? 200 : 206, headers });
}
