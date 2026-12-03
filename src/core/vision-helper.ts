import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/*
 * Where the compiled Apple Vision subject finder is. The doctor reads it as a requirement;
 * video.reframe (src/tools/vision-subjects.ts) compiles into it and runs it.
 */

/**
 * The Swift source of the Apple Vision subject finder, shipped with mycs.
 */
export const VISION_SOURCE = join('swift', 'vision-subjects.swift');

/**
 * The compiled helper in the studio home: one per version of the Swift source, so an update of
 * mycs compiles it again. It is never committed or shipped as a binary.
 */
export function visionHelperFile(home: string, source: string): string {
  const hash = createHash('sha256').update(readFileSync(source)).digest('hex').slice(0, 16);
  return join(home, 'cache', 'vision-subjects', hash, 'mycs-vision-subjects');
}
