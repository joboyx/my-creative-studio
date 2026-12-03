import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  type ToolCheckResult,
  ToolFailure,
  type ToolRun,
  type ToolRunInput,
} from '../../core/tools/contract.js';
import { analyzeMedia, probeMedia, runMedia, runMediaBytes } from '../ffmpeg.js';
import { numberValue } from '../inputs.js';
import { notRun, round3, stretchCheck } from '../measure.js';
import { socialThresholds } from '../profile.js';
import { fileHash, requireBlender, runBlender } from './blender.js';

/**
 * The quality of the H.264 encode of the frames (lower is better; 18 looks the same).
 */
const CRF = 18;

/**
 * The largest frame side the render tools take, in pixels.
 */
export const MAX_SIDE = 4096;

/**
 * A pixel this dark (0 to 1) counts as black in the `black` check of a still, as in the video
 * `black_frames` check's default.
 */
export const STILL_BLACK_PIXEL = 0.1;

/**
 * The share of black pixels from which a still counts as black.
 */
export const STILL_BLACK_SHARE = 0.98;

const renderFacts = z.object({
  blender: z.string(),
  engine: z.string(),
  // The GPU (or the CPU fallback) the frames were rendered on, as Blender names it.
  device: z.string(),
  frames: z.number(),
  camera: z.string(),
  added_camera: z.boolean(),
});

/**
 * What a Blender render step wrote: the PNG frames in order and the facts of the render.
 */
interface Rendered {
  frames: string[];
  facts: z.infer<typeof renderFacts>;
  settings: Record<string, unknown>;
}

function text(input: ToolRunInput, name: string): string {
  return String(input.values[name]);
}

/*
 * The .blend of the scene asset: `scene3d.build` saved it next to its script and recorded its
 * path and hash. A changed or missing .blend is refused, so a render always shows the scene
 * of the asset it names.
 */
function sceneBlend(input: ToolRunInput): { file: string; path: string } {
  const scene = input.assets['scene'];
  if (scene === undefined) throw new Error('the scene input is required');
  const settings = scene.record.made.settings ?? {};
  const path = settings['blend'];
  const hash = settings['blend_hash'];
  if (scene.record.made.tool !== 'scene3d.build' || typeof path !== 'string') {
    throw new ToolFailure(
      `--scene ${scene.record.id} was not made by scene3d.build`,
      'pass the GLB asset that mycs run scene3d.build made',
    );
  }
  const file = join(input.projectDir, path);
  if (!existsSync(file) || fileHash(file) !== hash) {
    throw new ToolFailure(
      `the scene file ${path} of ${scene.record.id} is missing or changed since that build`,
      `run mycs run scene3d.build --script ${String(settings['script'])} again and render the new asset`,
    );
  }
  return { file, path };
}

function frameSize(input: ToolRunInput): { width: number; height: number } {
  const width = numberValue(input, 'width');
  const height = numberValue(input, 'height');
  for (const [flag, side] of [
    ['--width', width],
    ['--height', height],
  ] as const) {
    if (!Number.isInteger(side) || side < 16 || side > MAX_SIDE || side % 2 !== 0) {
      throw new ToolFailure(
        `${flag} ${side} is not an even whole number from 16 to ${MAX_SIDE}`,
        'H.264 needs even sides: use 1080, 1920 or 720',
      );
    }
  }
  return { width, height };
}

function engineValue(input: ToolRunInput): 'eevee' | 'cycles' {
  const engine = text(input, 'engine');
  if (engine !== 'eevee' && engine !== 'cycles') {
    throw new ToolFailure(
      `--engine ${engine} is not eevee or cycles`,
      'use eevee (fast) or cycles',
    );
  }
  return engine;
}

async function renderFrames(input: ToolRunInput, args: string[]): Promise<Rendered> {
  const blend = sceneBlend(input);
  const blender = requireBlender();
  const framesDir = join(input.outDir, 'frames');
  const factsFile = join(input.outDir, 'render.json');
  const engine = engineValue(input);
  const samples = numberValue(input, 'samples');
  await runBlender(
    blender,
    'render',
    [
      ...['--blend', blend.file, '--frames-dir', framesDir, '--facts', factsFile],
      ...['--engine', engine, '--samples', String(samples), ...args],
    ],
    `the render of ${blend.path}`,
    'read the Blender error above; a scene that builds renders unless a file it uses moved',
  );
  const facts = renderFacts.parse(JSON.parse(readFileSync(factsFile, 'utf8')));
  const frames = readdirSync(framesDir)
    .filter((name) => /^frame_\d{4}\.png$/.test(name))
    .sort()
    .map((name) => join(framesDir, name));
  return {
    frames,
    facts,
    settings: {
      blend: blend.path,
      engine: facts.engine,
      device: facts.device,
      samples,
      blender: facts.blender,
    },
  };
}

function sizeCheck(found: string | undefined, want: string): ToolCheckResult {
  if (found === undefined) return notRun('size', 'no picture in the output');
  return {
    name: 'size',
    metric: 'pixels',
    value: found,
    threshold: want,
    verdict: found === want ? 'pass' : 'fail',
  };
}

/**
 * The `frames` check: the video holds as many frames as were asked for.
 */
export function framesCheck(counted: number, asked: number, fps: number): ToolCheckResult {
  return {
    name: 'frames',
    metric: 'frames',
    value: counted,
    threshold: asked,
    verdict: counted === asked ? 'pass' : 'fail',
    evidence: `${counted} frames in the video at ${fps} fps (${round3(counted / fps)} s); ${asked} asked`,
  };
}

/*
 * Counts the video frames of a file by decoding it (ffprobe -count_frames).
 */
async function countFrames(file: string): Promise<number> {
  const { stdout } = await runMedia('ffprobe', [
    ...['-v', 'error', '-select_streams', 'v:0', '-count_frames'],
    ...['-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file],
  ]);
  return Number(stdout.trim());
}

/**
 * `scene3d.render`: renders the scene of a `scene3d.build` asset to an H.264 video in a headless
 * Blender, frame by frame: a turntable (the objects turn once around the vertical axis while the
 * camera and lights stay) or the scene's own camera path (`--mode camera`). Eevee by default. A
 * scene with no camera gets one at a three-quarter view. Checks the frame count, the frame size
 * and black stretches.
 */
export const scene3dRender: ToolRun = async (input) => {
  const { width, height } = frameSize(input);
  const fps = numberValue(input, 'fps');
  const frames = numberValue(input, 'frames');
  const mode = text(input, 'mode');
  if (mode !== 'turntable' && mode !== 'camera') {
    throw new ToolFailure(`--mode ${mode} is not turntable or camera`, 'use turntable or camera');
  }
  if (!Number.isInteger(fps) || fps < 1 || fps > 120) {
    throw new ToolFailure(`--fps ${fps} is not a whole number from 1 to 120`, 'use 24, 30 or 60');
  }
  if (!Number.isInteger(frames) || frames < 1) {
    throw new ToolFailure(
      `--frames ${frames} is not a whole number of 1 or more`,
      'use fps × seconds, such as 120 for 4 s at 30 fps',
    );
  }
  const rendered = await renderFrames(input, [
    ...['--mode', mode, '--width', String(width), '--height', String(height)],
    ...['--fps', String(fps), '--frames', String(frames)],
  ]);
  const out = join(input.outDir, 'render.mp4');
  const encode = await encodeFrames(join(input.outDir, 'frames', 'frame_%04d.png'), fps, out);
  const made = await probeMedia(out);
  const analysis = await analyzeMedia(out, made, socialThresholds(input.settings));
  const found = made.video === undefined ? undefined : `${made.video.width}x${made.video.height}`;
  return {
    file: out,
    checks: [
      framesCheck(await countFrames(out), frames, fps),
      sizeCheck(found, `${width}x${height}`),
      stretchCheck('black_frames', 'black', analysis.black, 'no video stream'),
    ],
    settings: {
      ...rendered.settings,
      mode,
      width,
      height,
      fps,
      frames,
      camera: rendered.facts.camera,
      added_camera: rendered.facts.added_camera,
      ...encode,
    },
  };
};

/**
 * Encodes the numbered PNG frames to an H.264 MP4 (yuv420p, fast start) and returns the encode
 * settings to record. The one place the 3D tools encode video: when the studio's shared hardware
 * encoder choice lands, this function switches to it in one line.
 */
export async function encodeFrames(
  pattern: string,
  fps: number,
  out: string,
): Promise<Record<string, unknown>> {
  await runMedia('ffmpeg', [
    ...['-v', 'error', '-y', '-framerate', String(fps), '-i', pattern],
    ...['-c:v', 'libx264', '-crf', String(CRF), '-pix_fmt', 'yuv420p'],
    ...['-movflags', '+faststart', out],
  ]);
  return { codec: 'h264', encoder: 'libx264', crf: CRF };
}

/**
 * The `black` check of a still: the share of pixels darker than `STILL_BLACK_PIXEL`, measured on
 * a 64×64 grey copy, is under `STILL_BLACK_SHARE`.
 */
export async function stillBlackCheck(file: string): Promise<ToolCheckResult> {
  const { stdout } = await runMediaBytes('ffmpeg', [
    ...['-v', 'error', '-i', file, '-vf', 'scale=64:64,format=gray'],
    ...['-f', 'rawvideo', '-'],
  ]);
  const dark = stdout.filter((value) => value < STILL_BLACK_PIXEL * 255).length;
  const share = round3(dark / Math.max(stdout.length, 1));
  return {
    name: 'black',
    metric: 'share',
    value: share,
    threshold: STILL_BLACK_SHARE,
    verdict: share < STILL_BLACK_SHARE ? 'pass' : 'fail',
    evidence: `${Math.round(share * 100)}% of the pixels are black (under ${STILL_BLACK_PIXEL * 100}% level)`,
  };
}

/**
 * `scene3d.still`: renders one frame of the scene of a `scene3d.build` asset to a PNG in a
 * headless Blender (the scene's first frame unless `--frame`), Eevee by default. Checks the
 * size and that the picture is not black.
 */
export const scene3dStill: ToolRun = async (input) => {
  const { width, height } = frameSize(input);
  const frame = numberValue(input, 'frame');
  const rendered = await renderFrames(input, [
    ...['--mode', 'still', '--width', String(width), '--height', String(height)],
    ...(frame > 0 ? ['--frame', String(frame)] : []),
  ]);
  const out = rendered.frames[0];
  if (out === undefined) throw new Error('Blender wrote no frame');
  const made = await probeMedia(out);
  const found = made.video === undefined ? undefined : `${made.video.width}x${made.video.height}`;
  return {
    file: out,
    checks: [sizeCheck(found, `${width}x${height}`), await stillBlackCheck(out)],
    settings: {
      ...rendered.settings,
      width,
      height,
      ...(frame > 0 ? { frame } : {}),
      camera: rendered.facts.camera,
      added_camera: rendered.facts.added_camera,
    },
  };
};
