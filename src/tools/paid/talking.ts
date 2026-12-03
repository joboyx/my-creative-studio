import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { findInstalledFile } from '../../core/installed-file.js';
import { valid } from '../../core/tools/assets.js';
import { type ToolCheckResult, ToolFailure } from '../../core/tools/contract.js';
import { type MediaInfo, runMediaBytes } from '../ffmpeg.js';
import { type UvPython, runHelper, uvArgs, uvMissing } from '../helper.js';
import { notRun, round3 } from '../measure.js';

/**
 * The pinned Python packages of the face helper (`python/face_track.py`). OpenCV 4 is pinned: it
 * ships the Haar face cascade the helper uses, which OpenCV 5 dropped.
 */
export const FACE_PYTHON: UvPython = {
  python: '3.12',
  packages: ['opencv-python-headless==4.14.0.94', 'numpy==2.5.5'],
};

/**
 * How far the length of a talking-head video may be from the length of its audio before the
 * `duration` check fails, in seconds: a cut-off word or a long silent tail both show.
 */
export const TALKING_DURATION_TOLERANCE_S = 0.5;

/**
 * The share of the frames that must show a face for the `face` check to pass.
 */
export const FACE_MIN_SHARE = 0.9;

/**
 * The largest offset between the mouth and the sound that passes the `av_sync` check, in seconds:
 * about two frames at 25 fps, where most viewers start to notice.
 */
export const AV_SYNC_MAX_S = 0.08;

/**
 * The offsets the `av_sync` check searches, in seconds either way.
 */
export const AV_SYNC_SEARCH_S = 0.5;

/**
 * The weakest correlation between mouth motion and loudness that counts as a measurement. Below
 * it (a still mouth, music under the voice, a face too small), the check is `not_run`: the offset
 * is unknown, not zero.
 */
export const AV_SYNC_MIN_CORRELATION = 0.2;

/**
 * What the face helper writes: the frame rate it read and, per frame, whether a face shows and
 * how much the mouth area changed from the frame before (null without a face in both).
 */
export const faceTrack = z.object({
  fps: z.number().positive(),
  frames: z.array(z.object({ face: z.boolean(), mouth: z.number().nullable() })),
});

/**
 * A face track.
 */
export type FaceTrack = z.infer<typeof faceTrack>;

/**
 * Runs the face helper on a video and writes its JSON to `out`, or throws. The shipped runner
 * starts `python/face_track.py` through uv; the test bundle passes a fake one.
 */
export type FaceRunner = (request: { video: string; out: string }) => Promise<void>;

/**
 * The shipped face runner: `uv run … python python/face_track.py <video> --out <json>`, on the
 * CPU. The first run downloads OpenCV (about 45 MB) into the uv cache.
 */
export const uvFaceRunner: FaceRunner = async ({ video, out }) => {
  const script = findInstalledFile(import.meta.url, join('python', 'face_track.py'));
  await runHelper('uv', uvArgs(FACE_PYTHON, script, [video, '--out', out]), {
    missing: () => uvMissing('the face and lip-sync checks run OpenCV through uv'),
    failed: (code, last) =>
      new ToolFailure(
        `the face check failed (exit ${String(code)}): ${last}`,
        'the lines above on stderr show the full error',
      ),
  });
};

/**
 * The loudness of a mono signal per video frame: the root mean square of the samples within half
 * a frame of each frame's time (a frame shows the instant it starts at), for `frames` frames at
 * `fps`.
 */
export function loudnessPerFrame(
  samples: Float32Array,
  rate: number,
  fps: number,
  frames: number,
): number[] {
  const span = rate / fps;
  return Array.from({ length: frames }, (_, index) => {
    const start = Math.max(0, Math.floor((index - 0.5) * span));
    const end = Math.min(samples.length, Math.floor((index + 0.5) * span));
    let sum = 0;
    for (let i = start; i < end; i += 1) sum += (samples[i] ?? 0) ** 2;
    return end > start ? Math.sqrt(sum / (end - start)) : 0;
  });
}

/**
 * The lag, in frames, at which `picture` follows `sound` best, and the Pearson correlation
 * there, over lags from `-maxLag` to `maxLag`. A positive lag means the picture comes late (the
 * mouth moves after the sound). Frames where `picture` is null are left out of each sum.
 */
export function bestLag(
  sound: readonly number[],
  picture: readonly (number | null)[],
  maxLag: number,
): { lag: number; correlation: number } | undefined {
  let best: { lag: number; correlation: number } | undefined;
  for (let lag = -maxLag; lag <= maxLag; lag += 1) {
    const pairs: [number, number][] = [];
    for (let i = 0; i < picture.length; i += 1) {
      const p = picture[i];
      const s = sound[i - lag];
      if (p !== null && p !== undefined && s !== undefined) pairs.push([s, p]);
    }
    const correlation = pearson(pairs);
    if (correlation !== undefined && (best === undefined || correlation > best.correlation)) {
      best = { lag, correlation };
    }
  }
  return best;
}

function pearson(pairs: readonly [number, number][]): number | undefined {
  if (pairs.length < 10) return undefined;
  const n = pairs.length;
  const meanA = pairs.reduce((sum, [a]) => sum + a, 0) / n;
  const meanB = pairs.reduce((sum, [, b]) => sum + b, 0) / n;
  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (const [a, b] of pairs) {
    cov += (a - meanA) * (b - meanB);
    varA += (a - meanA) ** 2;
    varB += (b - meanB) ** 2;
  }
  if (varA === 0 || varB === 0) return undefined;
  return cov / Math.sqrt(varA * varB);
}

/**
 * The `face` check: a face shows in at least `FACE_MIN_SHARE` of the frames.
 */
export function faceCheck(track: FaceTrack): ToolCheckResult {
  const total = track.frames.length;
  if (total === 0) return notRun('face', 'the face helper read no frames');
  const withFace = track.frames.filter((frame) => frame.face).length;
  const share = withFace / total;
  return {
    name: 'face',
    metric: 'share of frames',
    value: round3(share),
    threshold: `>= ${FACE_MIN_SHARE}`,
    verdict: share >= FACE_MIN_SHARE ? 'pass' : 'fail',
    evidence: `a frontal face in ${withFace} of ${total} frames`,
  };
}

/**
 * The `av_sync` check: the offset between the mouth motion and the loudness of the sound track,
 * from the lag where they correlate best. `not_run` when they do not correlate enough to tell.
 */
export function syncCheck(track: FaceTrack, loudness: readonly number[]): ToolCheckResult {
  const maxLag = Math.round(AV_SYNC_SEARCH_S * track.fps);
  const found = bestLag(
    loudness,
    track.frames.map((frame) => frame.mouth),
    maxLag,
  );
  if (found === undefined || found.correlation < AV_SYNC_MIN_CORRELATION) {
    const r = found === undefined ? 'none' : found.correlation.toFixed(2);
    return notRun(
      'av_sync',
      `the mouth motion does not follow the loudness clearly enough to measure an offset (best correlation ${r}, need ${AV_SYNC_MIN_CORRELATION}); watch the mouth against the words`,
    );
  }
  const offset = round3(found.lag / track.fps);
  return {
    name: 'av_sync',
    metric: 's',
    value: offset,
    threshold: `|offset| <= ${AV_SYNC_MAX_S}`,
    verdict: Math.abs(offset) <= AV_SYNC_MAX_S + 0.0005 ? 'pass' : 'fail',
    evidence: `${offset > 0 ? 'the mouth moves after the sound' : offset < 0 ? 'the mouth moves before the sound' : 'mouth and sound line up'} (lag ${found.lag} frames at ${round3(track.fps)} fps, correlation ${found.correlation.toFixed(2)})`,
  };
}

/**
 * The `duration` check of a talking-head video: as long as its audio, within
 * `TALKING_DURATION_TOLERANCE_S`.
 */
export function talkingDuration(made: number, audio: number | undefined): ToolCheckResult {
  if (!Number.isFinite(made)) return { name: 'duration', verdict: 'fail', evidence: 'no length' };
  if (audio === undefined) return notRun('duration', 'the length of the input audio is unknown');
  return {
    name: 'duration',
    metric: 's',
    value: round3(made),
    threshold: `${round3(audio)} ± ${TALKING_DURATION_TOLERANCE_S}`,
    verdict: Math.abs(made - audio) <= TALKING_DURATION_TOLERANCE_S ? 'pass' : 'fail',
    evidence: `the input audio runs ${round3(audio)} s`,
  };
}

const SAMPLE_RATE = 16_000;

/**
 * Measures a made talking-head or lip-sync video: its length against the input audio, a face in
 * the frames, and the offset between the mouth and the sound. `info` is undefined when the file
 * does not decode; then only the duration check fails and the others do not run.
 */
export async function talkingChecks(options: {
  file: string;
  info: MediaInfo | undefined;
  audioSeconds: number | undefined;
  outDir: string;
  runner: FaceRunner;
}): Promise<ToolCheckResult[]> {
  const { file, info, audioSeconds, outDir, runner } = options;
  if (info?.video === undefined) {
    return [
      talkingDuration(info?.duration_s ?? Number.NaN, audioSeconds),
      notRun('face', 'the file has no picture that decodes'),
      notRun('av_sync', 'the file has no picture that decodes'),
    ];
  }
  const duration = talkingDuration(info.duration_s, audioSeconds);
  const out = join(outDir, 'faces.json');
  let track: FaceTrack;
  try {
    await runner({ video: file, out });
    track = valid(faceTrack, 'face track', JSON.parse(readFileSync(out, 'utf8')));
  } catch (error) {
    /*
     * The provider made (and billed) the file: a face helper that cannot run (no uv, no network
     * for its first download) must not lose it. Both checks stay not_run with the reason.
     */
    const reason = `the face helper did not run: ${(error as Error).message}`;
    return [duration, notRun('face', reason), notRun('av_sync', reason)];
  }
  let sync: ToolCheckResult;
  if (info.audio === undefined) {
    sync = { name: 'av_sync', verdict: 'fail', evidence: 'the video has no sound track' };
  } else {
    const { stdout } = await runMediaBytes('ffmpeg', [
      '-v',
      'error',
      '-i',
      file,
      '-map',
      '0:a:0',
      '-ac',
      '1',
      '-ar',
      String(SAMPLE_RATE),
      '-f',
      'f32le',
      '-',
    ]);
    const samples = new Float32Array(
      stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength),
    );
    sync = syncCheck(track, loudnessPerFrame(samples, SAMPLE_RATE, track.fps, track.frames.length));
  }
  return [duration, faceCheck(track), sync];
}
