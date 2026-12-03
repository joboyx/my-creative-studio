import { ToolFailure, type ToolRun } from '../core/tools/contract.js';
import { analysisDecode, encodeVideo, encoderSettings, stepAudio, stepOutput } from './encode.js';
import { makePreview } from './preview.js';
import { type MediaInfo, analyzeMedia, probeMedia, runMedia } from './ffmpeg.js';
import { numberValue, sourceFile } from './inputs.js';
import { barsCheck, notRun, round3, sizeCheck, stretchCheck } from './measure.js';
import { type PictureBox, detectPicture, pictureBands } from './picture.js';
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

/*
 * The pixels trimmed off each side of the picture area that has a black band: a compressed
 * source fades from the band to the picture over a row or two, which the upscale to 1920 rows
 * would turn into a dark line.
 */
const SOFT_EDGE_PX = 2;

/**
 * The area of the source to crop from: the picture area inside the black bands, with
 * `SOFT_EDGE_PX` trimmed off each side that has a band, on even pixels. The whole frame when
 * the source has no band, or when every sampled frame is black.
 */
export function pictureArea(
  detected: PictureBox | undefined,
  source: { width: number; height: number },
): PictureBox {
  if (detected === undefined) return { x: 0, y: 0, width: source.width, height: source.height };
  const bands = pictureBands(detected, source);
  const left = bands.left > 0 ? detected.x + SOFT_EDGE_PX : 0;
  const top = bands.top > 0 ? detected.y + SOFT_EDGE_PX : 0;
  const right = detected.x + detected.width - (bands.right > 0 ? SOFT_EDGE_PX : 0);
  const bottom = detected.y + detected.height - (bands.bottom > 0 ? SOFT_EDGE_PX : 0);
  // Round the edges inward to even pixels: H.264 with 4:2:0 chroma crops on even offsets.
  const x = Math.ceil(left / 2) * 2;
  const y = Math.ceil(top / 2) * 2;
  return { x, y, width: even(right - x), height: even(bottom - y) };
}

/**
 * The crop window, in source pixels, of the largest `width`:`height` area of the picture area
 * `picture`. Its horizontal centre is at `cropX` (a fraction of the source width `sourceWidth`),
 * moved in so the window stays inside the picture; a picture narrower than the aspect is cropped
 * at its vertical centre.
 */
export function cropWindow(
  picture: PictureBox,
  sourceWidth: number,
  aspect: { width: number; height: number },
  cropX: number,
): { w: number; h: number; x: number; y: number } {
  const wide = picture.width * aspect.height >= picture.height * aspect.width;
  const w = wide ? even((picture.height * aspect.width) / aspect.height) : even(picture.width);
  const h = wide ? even(picture.height) : even((picture.width * aspect.height) / aspect.width);
  const centre = cropX * sourceWidth - picture.x;
  const x = picture.x + even(Math.min(Math.max(centre - w / 2, 0), picture.width - w));
  const y = picture.y + even((picture.height - h) / 2);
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
 * `social-9x16` profile (1080x1920): a crop of the largest 9:16 window of the source's picture
 * area (inside any black bands of a letterboxed, pillarboxed or windowboxed source, found over
 * `in`–`out` and recorded as `picture` in the record settings), centred at `crop_x`, scaled to
 * size. The clip is an intermediate: H.264 and AAC in an `.mp4` (ProRes 422 and PCM audio in a
 * `.mov` with an H.264 preview for the page with the setting `intermediates: prores`), decoded on
 * the GPU when the machine can (see `encodeVideo`). The cut seeks
 * frame-accurately (input seek with a re-encode). Checks the clip: duration within one frame of
 * `out - in`, frame size, no black stretch, no black band at an edge, audio present.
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

  const picture = pictureArea(
    await detectPicture(
      file,
      { start, end },
      limits.black_pixel_threshold,
      analysisDecode(input, info.video.codec),
    ),
    info.video,
  );
  const crop = cropWindow(
    picture,
    info.video.width,
    { width: limits.width, height: limits.height },
    cropX,
  );
  // The clip only feeds the captions and the delivery: an intermediate (see proresIntermediates).
  const out = stepOutput(input, input.outDir, 'clip', true);
  const scale = `${limits.width}:${limits.height}`;
  // -ss before -i seeks the input; with a re-encode the first frame is the one at --in.
  const used = await encodeVideo(
    input,
    'auto',
    { crf: 18 },
    (args) =>
      runMedia('ffmpeg', [
        ...['-v', 'error', '-y', ...args.input, ...args.decode],
        ...['-ss', String(start), '-i', file, '-t', String(end - start)],
        ...['-map', '0:v:0', '-map', '0:a:0?', '-vf', args.chain, ...args.output],
        ...stepAudio(input, true, ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000']),
        // No source metadata (titles, dates) in the clip, so the same cut makes the same file.
        ...['-map_metadata', '-1', '-movflags', '+faststart', out],
      ]),
    {
      codec: info.video.codec,
      rotated: info.video.rotation !== undefined,
      intermediate: true,
      steps: [
        // crop on GPU frames only moves the frame's crop window; scale_vt applies it.
        {
          cpu: `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`,
          gpu: `crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`,
        },
        { cpu: `scale=${scale}:flags=lanczos`, gpu: `scale_vt=${scale}` },
        { cpu: 'setsar=1', gpu: 'setsar=1' },
      ],
    },
  );

  const clip = await probeMedia(out);
  const decode = analysisDecode(input, clip.video?.codec);
  const [analysis, clipPicture, preview] = await Promise.all([
    analyzeMedia(out, clip, limits, decode),
    detectPicture(out, { start: 0, end: clip.duration_s }, limits.black_pixel_threshold, decode),
    makePreview(input, out, clip, input.outDir),
  ]);
  const expected = round3(end - start);
  const frame = 1 / info.video.fps;
  const measured = round3(clip.duration_s);
  return {
    file: out,
    ...(preview === undefined ? {} : { preview }),
    settings: { picture, ...encoderSettings(used) },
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
      clip.video === undefined
        ? notRun('no_bars', 'no video stream')
        : barsCheck(clipPicture, clip.video, limits),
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
