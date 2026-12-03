import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { findInstalledFile } from '../core/installed-file.js';
import { ToolFailure } from '../core/tools/contract.js';
import { spawnTool } from './children.js';
import { runHelper } from './helper.js';
import { type SubjectFile, subjectBox, subjectFile } from './subject-path.js';

/**
 * The Swift source of the Apple Vision subject finder, shipped with mycs.
 */
export const VISION_SOURCE = join('swift', 'vision-subjects.swift');

/**
 * Why the Apple Vision path cannot run here: no `swiftc`, a failed compile, or a helper that
 * failed on the video (AVFoundation cannot read every format OpenCV can). The caller falls back
 * to the OpenCV subject finder.
 */
export class VisionUnavailable extends ToolFailure {
  constructor(message: string) {
    super(message, 'run video.reframe with --device cpu to use the OpenCV subject finder');
  }
}

/**
 * The compiled helper in the studio home: one per version of the Swift source, so an update of
 * mycs compiles it again. It is never committed or shipped as a binary.
 */
export function visionHelperFile(home: string, source: string): string {
  const hash = createHash('sha256').update(readFileSync(source)).digest('hex').slice(0, 16);
  return join(home, 'cache', 'vision-subjects', hash, 'mycs-vision-subjects');
}

/**
 * Compiles the Swift helper with `swiftc -O` into the studio home once (a few seconds) and
 * returns its path; a later call finds it. Throws VisionUnavailable when `swiftc` is missing or
 * the compile fails.
 */
export async function buildVisionHelper(
  home: string,
  source: string = findInstalledFile(import.meta.url, VISION_SOURCE),
  swiftc = 'swiftc',
): Promise<string> {
  const binary = visionHelperFile(home, source);
  if (existsSync(binary)) return binary;
  mkdirSync(dirname(binary), { recursive: true });
  const part = `${binary}.part-${process.pid}`;
  process.stderr.write('video.reframe: compiling the Apple Vision subject finder once (swiftc)\n');
  await runHelper(swiftc, ['-O', '-o', part, source], {
    missing: () => new VisionUnavailable('swiftc is not installed (xcode-select --install)'),
    failed: (code, last) => new VisionUnavailable(`swiftc failed (exit ${String(code)}): ${last}`),
  });
  renameSync(part, binary);
  return binary;
}

const videoLine = z.object({
  type: z.literal('video'),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().positive(),
  duration_s: z.number().nonnegative(),
});
const sampleLine = z.object({
  type: z.literal('sample'),
  t: z.number().nonnegative(),
  subjects: z.array(subjectBox),
});
const doneLine = z.object({ type: z.literal('done'), samples: z.number().int().nonnegative() });

/**
 * Reads the JSON lines of the helper into a subjects file: a `video` line first, one `sample`
 * line per sampled frame, and a `done` line last that counts them. Throws VisionUnavailable when
 * a line does not follow the protocol or the output stops before `done`.
 */
export function readVisionLines(text: string): SubjectFile {
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  const parse = <T>(schema: z.ZodType<T>, line: string | undefined, what: string): T => {
    if (line === undefined) {
      throw new VisionUnavailable(`the Vision helper stopped before its ${what} line`);
    }
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new VisionUnavailable(`the Vision helper wrote a ${what} line that is not JSON`);
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new VisionUnavailable(`the Vision helper wrote no valid ${what} line`);
    }
    return parsed.data;
  };
  const video = parse(videoLine, lines[0], 'video');
  const done = parse(doneLine, lines.length < 2 ? undefined : lines.at(-1), 'done');
  const samples = lines.slice(1, -1).map((line) => parse(sampleLine, line, 'sample'));
  if (done.samples !== samples.length) {
    throw new VisionUnavailable(
      `the Vision helper counted ${done.samples} samples but wrote ${samples.length}`,
    );
  }
  return subjectFile.parse({
    width: video.width,
    height: video.height,
    fps: video.fps,
    duration_s: video.duration_s,
    samples: samples.map((sample) => ({ t: sample.t, subjects: sample.subjects })),
  });
}

/**
 * Runs the compiled helper on a video at `fps` samples per second and writes the subjects JSON
 * to `out`. Its stderr goes to the CLI's stderr. Throws VisionUnavailable when it cannot start,
 * exits with an error, or breaks the protocol.
 */
export function runVisionHelper(
  binary: string,
  video: string,
  out: string,
  fps: number,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawnTool(binary, [video, '--fps', String(fps)]);
    const stdout: Buffer[] = [];
    let tail = '';
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      process.stderr.write(chunk);
      tail = (tail + chunk.toString('utf8')).slice(-2000);
    });
    child.on('error', (error) => {
      reject(new VisionUnavailable(`the Vision helper did not start: ${error.message}`));
    });
    child.on('close', (code) => {
      if (code !== 0) {
        const last = tail.trim().split('\n').at(-1) ?? '';
        reject(new VisionUnavailable(`the Vision helper failed (exit ${String(code)}): ${last}`));
        return;
      }
      try {
        const subjects = readVisionLines(Buffer.concat(stdout).toString('utf8'));
        writeFileSync(out, JSON.stringify(subjects));
        resolve();
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
}
