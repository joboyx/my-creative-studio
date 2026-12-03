import { randomBytes } from 'node:crypto';
import {
  constants,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { replaceFile } from '../fs-retry.js';

/**
 * The content of one snapshot file: a file to copy, or the bytes or text to write.
 */
export type SinkBody = { file: string } | { data: string | Buffer };

/**
 * Where a snapshot is written: a local folder or a bucket. A path is relative to the snapshot's
 * root and uses `/`.
 */
export interface Sink {
  /**
   * Tells whether the sink already holds a file at the path.
   */
  has(path: string): Promise<boolean>;
  /**
   * Writes one file. `immutable` marks a path that names its content (a page asset, a media file):
   * a sink may tell caches to keep it for good.
   */
  put(path: string, body: SinkBody, kind: 'immutable' | 'mutable'): Promise<void>;
}

/**
 * A local folder as a sink. A file to copy is hard-linked when `link` is set and the folder is on
 * the same disk (no copy of a large video), else copied (a clone where the file system can).
 * Every write lands under a temp name and is renamed into place, so a reader never sees half a
 * file.
 */
export class DirSink implements Sink {
  /**
   * Makes a sink over `root`; it is created on the first write.
   */
  constructor(
    readonly root: string,
    private readonly link = false,
  ) {}

  /**
   * Tells whether the folder holds the file.
   */
  has(path: string): Promise<boolean> {
    return Promise.resolve(existsSync(join(this.root, path)));
  }

  /**
   * Writes one file.
   */
  put(path: string, body: SinkBody): Promise<void> {
    const target = join(this.root, path);
    mkdirSync(dirname(target), { recursive: true });
    const temp = `${target}.${randomBytes(4).toString('hex')}.part`;
    try {
      if ('data' in body) writeFileSync(temp, body.data);
      else this.copy(body.file, temp);
      // A viewer or a sync client can be reading the file this replaces.
      replaceFile(temp, target);
    } finally {
      rmSync(temp, { force: true });
    }
    return Promise.resolve();
  }

  private copy(source: string, temp: string): void {
    if (this.link) {
      try {
        linkSync(source, temp);
        return;
      } catch (error) {
        // Another disk (EXDEV) or a file system with no hard links: copy instead.
        if (
          !['EXDEV', 'EPERM', 'ENOTSUP', 'EMLINK'].includes(
            (error as NodeJS.ErrnoException).code ?? '',
          )
        ) {
          throw error;
        }
      }
    }
    copyFileSync(source, temp, constants.COPYFILE_FICLONE);
  }
}
