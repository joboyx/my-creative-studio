import { closeSync, openSync, readSync, rmSync, statSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { replaceFile } from '../fs-retry.js';

const CHUNK = 1 << 20;
const LIMIT = 0xffffffff;

/**
 * A zip file would pass the 4 GB limit of a plain zip.
 */
export class ZipTooLargeError extends Error {
  /**
   * Makes the error.
   */
  constructor() {
    super('the snapshot is larger than 4 GB, the limit of a zip file');
    this.name = 'ZipTooLargeError';
  }
}

function fileCrc(fd: number, size: number, buffer: Buffer): number {
  let crc = 0;
  for (let at = 0; at < size;) {
    const read = readSync(fd, buffer, 0, Math.min(CHUNK, size - at), at);
    crc = crc32(buffer.subarray(0, read), crc);
    at += read;
  }
  return crc;
}

/**
 * Writes the files of a folder (relative paths with `/`) into one zip file, stored without
 * compression: the media is compressed already, and any unzip tool reads a stored zip. The zip
 * is written under a temp name and renamed into place.
 */
export function writeZip(folder: string, paths: readonly string[], zipFile: string): number {
  const temp = `${zipFile}.part`;
  const out = openSync(temp, 'w');
  const buffer = Buffer.alloc(CHUNK);
  const central: Buffer[] = [];
  let offset = 0;
  const write = (data: Buffer) => {
    writeSync(out, data);
    offset += data.length;
    if (offset > LIMIT) throw new ZipTooLargeError();
  };
  try {
    for (const path of paths) {
      const file = join(folder, path);
      const size = statSync(file).size;
      const name = Buffer.from(path, 'utf8');
      const fd = openSync(file, 'r');
      try {
        const crc = fileCrc(fd, size, buffer);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4); // version needed
        local.writeUInt16LE(0x0800, 6); // UTF-8 names
        local.writeUInt16LE(0, 8); // stored
        local.writeUInt32LE(0, 10); // time and date: none
        local.writeUInt32LE(crc >>> 0, 14);
        local.writeUInt32LE(size, 18);
        local.writeUInt32LE(size, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);
        const header = offset;
        write(local);
        write(name);
        for (let at = 0; at < size;) {
          const read = readSync(fd, buffer, 0, Math.min(CHUNK, size - at), at);
          write(buffer.subarray(0, read));
          at += read;
        }
        const entry = Buffer.alloc(46);
        entry.writeUInt32LE(0x02014b50, 0);
        entry.writeUInt16LE(20, 4); // made by
        entry.writeUInt16LE(20, 6); // version needed
        entry.writeUInt16LE(0x0800, 8);
        entry.writeUInt16LE(0, 10);
        entry.writeUInt32LE(0, 12);
        entry.writeUInt32LE(crc >>> 0, 16);
        entry.writeUInt32LE(size, 20);
        entry.writeUInt32LE(size, 24);
        entry.writeUInt16LE(name.length, 28);
        entry.writeUInt32LE(header, 42);
        central.push(entry, name);
      } finally {
        closeSync(fd);
      }
    }
    const start = offset;
    for (const part of central) write(part);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(paths.length, 8);
    end.writeUInt16LE(paths.length, 10);
    end.writeUInt32LE(offset - start, 12);
    end.writeUInt32LE(start, 16);
    write(end);
  } catch (error) {
    closeSync(out);
    rmSync(temp, { force: true });
    throw error;
  }
  closeSync(out);
  replaceFile(temp, zipFile);
  return offset;
}
