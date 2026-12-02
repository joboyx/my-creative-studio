import { join } from 'node:path';
import { ToolFailure, type ToolRun } from '../core/tools/contract.js';
import { type MediaInfo, analyzeMedia, probeMedia, runMedia } from './ffmpeg.js';
import { numberValue, sourceFile } from './inputs.js';
import { round3, sizeCheck, stretchCheck } from './measure.js';
import { socialThresholds } from './profile.js';

/**
 * The aspect ratios `video.cut` makes. Only the vertical social format in this version.
 */
const ASPECTS = ['9:16'];

/**
 * Rounds down to an even number: H.264 with 4:2:0 chroma needs even sizes.
 */
function even(value: number): number {
  return Math.floor(value / 2) * 2;
}

/**
 * The crop window, in source pixels, of the largest `width`:`height` area of the source. Its
 * horizontal centre is at `cropX` (a fraction of the source width), moved in so the window stays
 * inside the frame; a source narrower than the aspect is cropped at its vertical centre.
 */
export function cropWindow(
  source: { width: number; height: number },
  aspect: { width: number; height: number },
  cropX: number,
): { w: number; h: number; x: number; y: number } {
  const wide = source.width * aspect.height >= source.height * aspect.width;
  const w = wide ? even((source.height * aspect.width) / aspect.height) : even(source.width);
  const h = wide ? even(source.height) : even((source.width * aspect.height) / aspect.width);
  const x = even(Math.min(Math.max(cropX * source.width - w / 2, 0), source.width - w));
  const y = even((source.height - h) / 2);
  return { w, h, x, y };
}

function checkRange(info: MediaInfo, start: number, end: number, cropX: number): void {
  if (!(start >= 0 && start < end)) {
    throw new ToolFailure(
      `--in ${start} and --out ${end} are not a range`,
      'pass --in and --out in seconds, with 0 ≤ in < out',
    );
  }
  if (end > info.duration_s) {
    throw new ToolFailure(
      `--out ${end} is past the end of the source (${round3(info.duration_s)} s)`,
      `pass an --out of at most ${round3(info.duration_s)}`,
    );
  }
  if (!(cropX >= 0 && cropX <= 1)) {
    throw new ToolFailure(
      `--crop-x ${cropX} is not between 0 and 1`,
      'pass the horizontal centre of the crop as a fraction of the source width: 0 left, 0.5 centre, 1 right',
    );
  }
}

/**
 * `video.cut`: cuts `in`–`out` seconds of a source into a vertical clip at the size of the
 * `social-9x16` profile (1080x1920): a crop of the largest 9:16 window, centred at `crop_x`,
 * scaled to size; H.264 and AAC, with the index at the start of the file (faststart). The cut
 * seeks frame-accurately (input seek with a re-encode). Checks the clip: duration within one
 * frame of `out - in`, frame size, no black stretch, audio present.
 */
export const videoCut: ToolRun = async (input) => {
  const file = sourceFile(input);
  const start = numberValue(input, 'in');
  const end = numberValue(input, 'out');
  const cropX = numberValue(input, 'crop_x');
  const aspect = String(input.values['aspect']);
  if (!ASPECTS.includes(aspect)) {
    throw new ToolFailure(
      `--aspect ${aspect} is not supported`,
      `use --aspect ${ASPECTS.join('|')}`,
    );
  }
  const limits = socialThresholds(input.settings);
  const info = await probeMedia(file);
  if (info.video === undefined) {
    throw new ToolFailure('the source has no video stream', 'pass a video asset as --source');
  }
  checkRange(info, start, end, cropX);

  const crop = cropWindow(info.video, { width: limits.width, height: limits.height }, cropX);
  const out = join(input.outDir, 'clip.mp4');
  // -ss before -i seeks the input; with a re-encode the first frame is the one at --in.
  await runMedia('ffmpeg', [
    '-v',
    'error',
    '-ss',
    String(start),
    '-i',
    file,
    '-t',
    String(end - start),
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-vf',
    `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},scale=${limits.width}:${limits.height}:flags=lanczos,setsar=1`,
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    '18',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    // No source metadata (titles, dates) in the clip, so the same cut makes the same file.
    '-map_metadata',
    '-1',
    '-movflags',
    '+faststart',
    out,
  ]);

  const clip = await probeMedia(out);
  const analysis = await analyzeMedia(out, clip, limits);
  const expected = round3(end - start);
  const frame = 1 / info.video.fps;
  const measured = round3(clip.duration_s);
  return {
    file: out,
    checks: [
      {
        name: 'duration',
        metric: 's',
        value: measured,
        threshold: expected,
        // A rounding margin of 1 ms on top of one frame.
        verdict: Math.abs(clip.duration_s - expected) <= frame + 0.001 ? 'pass' : 'fail',
        evidence: `expected ${expected} s within one frame (${round3(frame)} s)`,
      },
      sizeCheck(clip, limits),
      stretchCheck('black_frames', 'black', analysis.black, 'no video stream'),
      clip.audio === undefined
        ? { name: 'audio', verdict: 'fail', evidence: 'no audio stream in the clip' }
        : {
            name: 'audio',
            value: `${clip.audio.codec} ${clip.audio.sample_rate} Hz`,
            verdict: 'pass',
          },
    ],
  };
};
