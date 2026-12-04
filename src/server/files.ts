import { closeSync, createReadStream, fstatSync, openSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { contentTypeOf } from '../core/content-type.js';
import { hashFd } from '../core/tools/assets.js';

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
  return bytesResponse(path, statSync(path).size, range, (start, end) =>
    createReadStream(path, { start, end }),
  );
}

function bytesResponse(
  path: string,
  size: number,
  range: string | undefined,
  read: (start: number, end: number) => Readable,
): Response {
  const headers = new Headers({ 'Content-Type': contentTypeOf(path), 'Accept-Ranges': 'bytes' });
  const wanted = range === undefined ? undefined : parseRange(range, size);
  if (wanted === 'unsatisfiable') {
    headers.set('Content-Range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const { start, end } = wanted ?? { start: 0, end: size - 1 };
  headers.set('Content-Length', String(end - start + 1));
  if (wanted !== undefined) headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  const body = Readable.toWeb(read(start, end)) as ReadableStream;
  return new Response(body, { status: wanted === undefined ? 200 : 206, headers });
}

/**
 * The hashes of the files the page server sent, keyed by what the file system says of each file
 * (device, inode, size, change and modify times), so a range request does not read the whole file
 * again. Any write or rename changes the inode or the change time, which a process cannot set
 * back, so a changed file is hashed again.
 */
export class FileHashes {
  private readonly known = new Map<string, { key: string; hash: string }>();

  /**
   * The hash of the open file `fd` at `path`.
   */
  of(path: string, fd: number): string {
    const stat = fstatSync(fd, { bigint: true });
    const key = `${stat.dev}:${stat.ino}:${stat.size}:${stat.ctimeNs}:${stat.mtimeNs}`;
    const cached = this.known.get(path);
    if (cached?.key === key) return cached.hash;
    const hash = hashFd(fd);
    this.known.set(path, { key, hash });
    return hash;
  }
}

/**
 * Like `fileResponse`, for a recorded file: it opens the file once, and sends its bytes from that
 * same handle only when they have the hash the run recorded (`expected`). Else it sends nothing
 * and returns the hash the file has now. A file swapped by name after the check cannot change
 * what this response sends.
 */
export function recordedFileResponse(
  path: string,
  expected: string,
  range: string | undefined,
  hashes: FileHashes,
): Response | { now: string } {
  const fd = openSync(path, 'r');
  let sending = false;
  try {
    const now = hashes.of(path, fd);
    if (now !== expected) return { now };
    const size = fstatSync(fd).size;
    const response = bytesResponse(path, size, range, (start, end) =>
      createReadStream(path, { fd, start, end, autoClose: true }),
    );
    sending = response.body !== null;
    return response;
  } finally {
    if (!sending) closeSync(fd);
  }
}
