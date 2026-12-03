import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { findInstalledFile } from '../core/installed-file.js';
import type { ToolCheckResult } from '../core/tools/contract.js';
import { FCPXML_DTD_ENV, FCPXML_DTD_NAME, fcpxmlDtdCandidates } from '../core/export/dtd.js';
import { spawnTool } from './children.js';
import { type UvPython, uvArgs } from './helper.js';
import { round3 } from './measure.js';

/**
 * The pinned Python packages of the timeline check: OpenTimelineIO and its FCP X XML adapter. uv
 * caches them, so only the first run downloads them.
 */
export const TIMELINE_PYTHON: UvPython = {
  python: '3.12',
  packages: ['opentimelineio==0.18.1', 'otio-fcpx-xml-adapter==1.0.0'],
};

/**
 * Returns the first FCPXML DTD file found (see `fcpxmlDtdCandidates`), or undefined.
 */
export function findFcpxmlDtd(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return fcpxmlDtdCandidates(env, homedir()).find((file) => existsSync(file));
}

/**
 * Runs a program with no shell and collects its stderr and exit code; `missing` is true when it
 * is not installed.
 */
function run(
  command: string,
  args: readonly string[],
): Promise<{ code: number | null; stderr: string; missing: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawnTool(command, args);
    let stderr = '';
    child.stdout.resume();
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => (stderr = (stderr + chunk).slice(-4000)));
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') resolve({ code: null, stderr: '', missing: true });
      else reject(error);
    });
    child.on('close', (code) => resolve({ code, stderr, missing: false }));
  });
}

/**
 * The `fcpxml_dtd` check: the file is valid against Apple's DTD of the same FCPXML version, read
 * with xmllint. Not run when no DTD or no xmllint is on this machine.
 */
export async function fcpxmlDtdCheck(file: string): Promise<ToolCheckResult> {
  const dtd = findFcpxmlDtd();
  if (dtd === undefined) {
    return {
      name: 'fcpxml_dtd',
      verdict: 'not_run',
      evidence: `Apple's ${FCPXML_DTD_NAME} is not on this machine (it ships inside Final Cut Pro and iMovie; ${FCPXML_DTD_ENV} names another copy)`,
    };
  }
  const result = await run('xmllint', ['--noout', '--dtdvalid', dtd, file]);
  if (result.missing) {
    return { name: 'fcpxml_dtd', verdict: 'not_run', evidence: 'xmllint is not installed' };
  }
  return result.code === 0
    ? { name: 'fcpxml_dtd', verdict: 'pass', evidence: `valid against ${FCPXML_DTD_NAME}` }
    : {
        name: 'fcpxml_dtd',
        verdict: 'fail',
        evidence: result.stderr.trim().split('\n').slice(0, 3).join(' '),
      };
}

/**
 * What the timeline check read: a summary per file (see `python/otio_check.py`).
 */
export interface TimelineSummary {
  /**
   * The timeline name.
   */
  name: string;
  /**
   * The length of the timeline in seconds.
   */
  duration_s: number;
  /**
   * The markers on the stack and the clips.
   */
  markers: number;
  /**
   * The tracks with their clip and transition counts.
   */
  tracks: { name: string; kind: string; clips: number; transitions: number; duration_s: number }[];
  /**
   * The media references.
   */
  media: string[];
}

/**
 * What the export should hold, to compare a reader's summary with.
 */
export interface ExpectedTimeline {
  /**
   * The length of the timeline in seconds.
   */
  duration_s: number;
  /**
   * The clips of the main track.
   */
  clips: number;
  /**
   * The markers.
   */
  markers: number;
  /**
   * The length of one frame in seconds: the tolerance of the length.
   */
  frame_s: number;
}

interface CheckOutput {
  version: string;
  otio?: { summary: TimelineSummary; same: boolean };
  fcpxml?: { summary: TimelineSummary } | { error: string };
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/**
 * Compares a reader's summary with what the export should hold: the length within one frame,
 * the clips of the first track and the markers. Returns the differences, empty when it matches.
 */
export function summaryDifferences(summary: TimelineSummary, expected: ExpectedTimeline): string[] {
  const differences: string[] = [];
  if (Math.abs(summary.duration_s - expected.duration_s) > expected.frame_s + 0.001) {
    differences.push(`length ${summary.duration_s} s, expected ${round3(expected.duration_s)} s`);
  }
  // The main track: V1 of the .otio; lane 0 (the primary storyline) as the FCP X adapter reads it.
  const track =
    summary.tracks.find((item) => item.name === 'V1' || item.name === '0') ?? summary.tracks[0];
  const main = track?.clips ?? 0;
  if (main !== expected.clips) {
    differences.push(`${main} clips on the main track, expected ${expected.clips}`);
  }
  if (summary.markers !== expected.markers) {
    differences.push(`${summary.markers} markers, expected ${expected.markers}`);
  }
  return differences;
}

/**
 * Reads the exported files with OpenTimelineIO through uv (`python/otio_check.py`) and returns
 * the checks: `otio_roundtrip` (the `.otio` reads, writes and reads again to the same timeline,
 * which holds the clips, markers and length of the export) and `fcpxml_read` (the FCP X XML
 * adapter, an independent reader, finds the same length, clips and markers in the `.fcpxml`).
 * Both are not run when uv is missing or cannot get the packages.
 */
export async function timelineReadChecks(
  files: { otio?: string; fcpxml?: string },
  summaryFile: string,
  expected: ExpectedTimeline,
): Promise<ToolCheckResult[]> {
  const names = [
    ...(files.otio === undefined ? [] : ['otio_roundtrip']),
    ...(files.fcpxml === undefined ? [] : ['fcpxml_read']),
  ];
  if (names.length === 0) return [];
  const script = findInstalledFile(import.meta.url, join('python', 'otio_check.py'));
  const args = [
    '--out',
    summaryFile,
    ...(files.otio === undefined ? [] : ['--otio', files.otio]),
    ...(files.fcpxml === undefined ? [] : ['--fcpxml', files.fcpxml]),
  ];
  const result = await run('uv', uvArgs(TIMELINE_PYTHON, script, args));
  if (result.missing || result.code !== 0 || !existsSync(summaryFile)) {
    const why = result.missing
      ? 'uv is not installed'
      : `the OpenTimelineIO check did not run: ${result.stderr.trim().split('\n').at(-1) ?? ''}`;
    return names.map((name) => ({ name, verdict: 'not_run', evidence: why }));
  }
  const output = JSON.parse(readFileSync(summaryFile, 'utf8')) as CheckOutput;
  const checks: ToolCheckResult[] = [];
  if (output.otio !== undefined) {
    const differences = summaryDifferences(output.otio.summary, expected);
    if (!output.otio.same) differences.push('the second read differs from the first');
    checks.push({
      name: 'otio_roundtrip',
      metric: 's',
      value: output.otio.summary.duration_s,
      threshold: round3(expected.duration_s),
      verdict: differences.length === 0 ? 'pass' : 'fail',
      evidence:
        differences.length === 0
          ? `OpenTimelineIO ${output.version} reads it, writes it and reads it again to the same timeline: ${count(output.otio.summary.tracks.length, 'track')}, ${count(expected.clips, 'clip')} on V1, ${count(expected.markers, 'marker')}`
          : differences.join('; '),
    });
  }
  if (output.fcpxml !== undefined) {
    if ('error' in output.fcpxml) {
      checks.push({
        name: 'fcpxml_read',
        verdict: 'fail',
        evidence: `the OpenTimelineIO FCP X XML adapter cannot read it: ${output.fcpxml.error}`,
      });
    } else {
      const differences = summaryDifferences(output.fcpxml.summary, expected);
      checks.push({
        name: 'fcpxml_read',
        metric: 's',
        value: output.fcpxml.summary.duration_s,
        threshold: round3(expected.duration_s),
        verdict: differences.length === 0 ? 'pass' : 'fail',
        evidence:
          differences.length === 0
            ? `the OpenTimelineIO FCP X XML adapter reads ${count(expected.clips, 'clip')} and ${count(expected.markers, 'marker')} over the same length`
            : differences.join('; '),
      });
    }
  }
  return checks;
}
