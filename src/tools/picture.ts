import { runMedia } from './ffmpeg.js';

/**
 * An area of a video frame in pixels: the left and top edge, the width and the height.
 */
export interface PictureBox {
  /**
   * The left edge in pixels.
   */
  x: number;
  /**
   * The top edge in pixels.
   */
  y: number;
  /**
   * The width in pixels.
   */
  width: number;
  /**
   * The height in pixels.
   */
  height: number;
}

/**
 * The thickness in pixels of the black band at each edge of a frame, outside its picture area.
 */
export interface Bands {
  /**
   * The band above the picture.
   */
  top: number;
  /**
   * The band below the picture.
   */
  bottom: number;
  /**
   * The band left of the picture.
   */
  left: number;
  /**
   * The band right of the picture.
   */
  right: number;
}

/*
 * The number of stretches of the range that are sampled, and the longest stretch in seconds. Five
 * stretches of 1 s find the picture area of a 30 s range in well under a second of decoding.
 */
const SAMPLES = 5;
const SAMPLE_MAX_S = 1;

/**
 * Reads the last box that the `cropdetect` filter logged, or undefined when it logged no box with
 * a positive size (on frames that are black all over, cropdetect logs a negative size).
 */
export function parseCropdetect(log: string): PictureBox | undefined {
  const last = [...log.matchAll(/crop=(-?\d+):(-?\d+):(-?\d+):(-?\d+)/g)].at(-1);
  if (last === undefined) return undefined;
  const [width, height, x, y] = last.slice(1).map(Number) as [number, number, number, number];
  return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}

/**
 * The smallest box that holds all the boxes.
 */
function union(boxes: readonly PictureBox[]): PictureBox {
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Finds the picture area of a video between `start` and `end` seconds: the part of the frame
 * inside the black bands of a letterboxed, pillarboxed or windowboxed video. It runs the
 * `cropdetect` filter on 5 short stretches spread over the range; each stretch gives the area
 * where any of its frames has a pixel brighter than `pixelThreshold` (0 to 1). The result holds
 * the area of every stretch, so a dark scene, which looks smaller, does not shrink it. Returns
 * undefined when every sampled frame is black. `decode` holds the decode options of the input (see
 * `analysisDecode`).
 */
export async function detectPicture(
  file: string,
  range: { start: number; end: number },
  pixelThreshold: number,
  decode: readonly string[] = [],
): Promise<PictureBox | undefined> {
  const step = (range.end - range.start) / SAMPLES;
  const length = Math.min(SAMPLE_MAX_S, step);
  const found = await Promise.all(
    Array.from({ length: SAMPLES }, async (_, index) => {
      const at = range.start + (index + 0.5) * step - length / 2;
      const { stderr } = await runMedia('ffmpeg', [
        '-hide_banner',
        '-nostats',
        ...decode,
        '-ss',
        String(at),
        '-i',
        file,
        '-t',
        String(length),
        '-map',
        '0:v:0',
        // skip=0: a short stretch has few frames, so every frame counts.
        '-vf',
        `cropdetect=limit=${pixelThreshold}:round=2:reset=0:skip=0`,
        '-f',
        'null',
        '-',
      ]);
      return parseCropdetect(stderr);
    }),
  );
  const boxes = found.filter((box): box is PictureBox => box !== undefined);
  return boxes.length === 0 ? undefined : union(boxes);
}

/**
 * The black bands of a frame of `frame` size around its picture area `box`.
 */
export function pictureBands(box: PictureBox, frame: { width: number; height: number }): Bands {
  return {
    top: box.y,
    bottom: frame.height - box.y - box.height,
    left: box.x,
    right: frame.width - box.x - box.width,
  };
}
