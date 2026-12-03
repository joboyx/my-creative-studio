import { extname, join } from 'node:path';
import type { ToolRunInput } from '../core/tools/contract.js';
import { encodeVideo } from './encode.js';
import { type MediaInfo, runMedia } from './ffmpeg.js';

/**
 * The longest side of a preview, in pixels.
 */
export const PREVIEW_LONG_SIDE = 960;

/**
 * The size of the preview of a `width` x `height` video: the longest side at most
 * `PREVIEW_LONG_SIDE`, the aspect kept, on even pixels.
 */
export function previewSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, PREVIEW_LONG_SIDE / Math.max(width, height));
  const even = (value: number) => Math.max(2, Math.round((value * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

/**
 * Makes the H.264 preview of a ProRes intermediate, for the studio page: browsers other than
 * Safari do not play ProRes. The preview is small (`previewSize`) and light (H.264 at CRF 26
 * quality, AAC 128 kbit/s); it is never an input of a later step, so its loss is not compounded.
 * Returns undefined for a file that is not a ProRes intermediate (`.mov`), which the page plays
 * as it is.
 */
export async function makePreview(
  input: Pick<ToolRunInput, 'home' | 'settings'>,
  file: string,
  info: MediaInfo,
  outDir: string,
): Promise<string | undefined> {
  if (extname(file) !== '.mov' || info.video === undefined) return undefined;
  const size = previewSize(info.video.width, info.video.height);
  const out = join(outDir, 'preview.mp4');
  await encodeVideo(
    input,
    'auto',
    { crf: 26 },
    (args) =>
      runMedia('ffmpeg', [
        ...['-v', 'error', '-y', ...args.input, ...args.decode, '-i', file],
        ...['-map', '0:v:0', '-map', '0:a:0?', '-vf', args.chain, ...args.output],
        ...['-c:a', 'aac', '-b:a', '128k', '-map_metadata', '-1', '-movflags', '+faststart', out],
      ]),
    {
      codec: info.video.codec,
      steps: [
        {
          cpu: `scale=${size.width}:${size.height}:flags=bilinear`,
          gpu: `scale_vt=${size.width}:${size.height}`,
        },
        { cpu: 'setsar=1', gpu: 'setsar=1' },
      ],
    },
  );
  return out;
}
