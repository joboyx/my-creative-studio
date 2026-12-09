// The hardware encode of a render is adapted from OpenMontage lib/render_profile.py (AGPL-3.0);
// modified: Remotion's Node API, the shared encoder choice and a software retry.
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { chooseH264 } from '../../core/accel.js';
import { hostFacts } from '../../core/devices.js';
import { renderConcurrency } from '../../core/machine-profile.js';
import {
  type ToolCheckResult,
  ToolFailure,
  type ToolRun,
  type ToolRunInput,
} from '../../core/tools/contract.js';
import { DELIVERABLE_NAME } from '../../core/versions.js';
import { type EncoderUsed, encoderSettings } from '../encode.js';
import { analyzeMedia, probeMedia } from '../ffmpeg.js';
import { notRun, round3, stretchCheck } from '../measure.js';
import { socialThresholds } from '../profile.js';
import { inMotionDir, loadMotionPackage, motionDir, requireMotion } from './cache.js';
import {
  RENDER_ENTRY,
  motionCode,
  motionRights,
  playedAssets,
  propsAssets,
  readProps,
  sourceHash,
} from './code.js';
import { MEDIA_BASE_ENV, serveProjectMedia } from './media.js';
import { soundSourceCheck } from './sound-source.js';

/**
 * A composition as Remotion's renderer selects it, as far as `motion.render` reads it.
 */
interface SelectedComposition {
  id: string;
  width: number;
  height: number;
  fps: number;
  durationInFrames: number;
  /**
   * The props the composition renders with: the input props over its `defaultProps`.
   */
  props: Record<string, unknown>;
}

/**
 * The parts of `@remotion/bundler` that `motion.render` calls.
 */
interface Bundler {
  bundle: (options: Record<string, unknown>) => Promise<string>;
}

/**
 * The parts of `@remotion/renderer` that `motion.render` calls.
 */
interface Renderer {
  selectComposition: (options: Record<string, unknown>) => Promise<SelectedComposition>;
  renderMedia: (options: Record<string, unknown>) => Promise<unknown>;
}

/**
 * The quality of the software H.264 encode (lower is better; 18 looks the same as the frames).
 */
const CRF = 18;

/**
 * The bits per pixel per frame of a hardware render: 16 Mbit/s at 1080x1920 and 60 fps, which
 * measured VMAF 96.2 against libx264 CRF 16 (the OpenMontage render profile notes).
 */
const HARDWARE_BITS_PER_PIXEL = 0.13;

/**
 * The OpenGL renderer of a hardware render: ANGLE draws the frames on the GPU. Headless Chrome
 * turns the GPU off by default, so blurs, shadows, gradients, transforms and WebGL fall to the
 * CPU without it.
 */
const HARDWARE_GL = 'angle';

/**
 * The most memory Remotion's compositor keeps for decoded OffthreadVideo frames: 2 GiB. With no
 * cap the compositor of a render with video in it grew to about 10 GB.
 */
export const RENDER_FRAME_CACHE_BYTES = 2 * 1024 ** 3;

/**
 * The Remotion options of a hardware render, or undefined when Remotion cannot encode with
 * `encoder` (it has hardware encode through VideoToolbox only): frames drawn on the GPU
 * (`HARDWARE_GL`), `required` hardware acceleration (a failure of either falls back to a
 * software render, with the reason), a bit rate from `HARDWARE_BITS_PER_PIXEL` (Remotion's
 * hardware path has no CRF), and half the CPU cores for OffthreadVideo decode, which the encoder
 * no longer uses (the two only gave a gain together).
 */
export function remotionHardware(
  encoder: string,
  composition: Pick<SelectedComposition, 'width' | 'height' | 'fps'>,
): Record<string, unknown> | undefined {
  if (encoder !== 'h264_videotoolbox') return undefined;
  const kbps = Math.max(
    2000,
    Math.round(
      (composition.width * composition.height * composition.fps * HARDWARE_BITS_PER_PIXEL) / 1000,
    ),
  );
  return {
    chromiumOptions: { gl: HARDWARE_GL },
    hardwareAcceleration: 'required',
    videoBitrate: `${kbps}k`,
    offthreadVideoThreads: Math.max(2, Math.floor(availableParallelism() / 2)),
  };
}

function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';
}

/*
 * Runs a Remotion step in the motion cache (`inMotionDir`: its headless browser) with console
 * output on stderr: Remotion and webpack may log with console.log, and stdout must stay the one
 * JSON line of the tool contract.
 */
async function remotionStep<T>(cacheDir: string, step: () => Promise<T>): Promise<T> {
  const { log, info, warn } = console;
  console.log = console.info = console.warn = console.error;
  try {
    return await inMotionDir(cacheDir, step);
  } finally {
    Object.assign(console, { log, info, warn });
  }
}

function value(input: ToolRunInput, name: string): string | undefined {
  const found = input.values[name];
  return found === undefined ? undefined : String(found);
}

/**
 * The `duration` check: the file is as long as the composition (`durationInFrames / fps`),
 * within one frame.
 */
export function durationCheck(measured: number, composition: SelectedComposition): ToolCheckResult {
  const expected = round3(composition.durationInFrames / composition.fps);
  const frame = 1 / composition.fps;
  return {
    name: 'duration',
    metric: 's',
    value: round3(measured),
    threshold: expected,
    // A rounding margin of 1 ms on top of one frame.
    verdict: Math.abs(measured - expected) <= frame + 0.001 ? 'pass' : 'fail',
    evidence: `${composition.durationInFrames} frames at ${composition.fps} fps; within one frame (${round3(frame)} s)`,
  };
}

/**
 * `motion.render`: renders a composition of a motion project to a video and records it as the
 * next version of `deliverable`. The steps are the brittle part of motion work, so the tool
 * owns them: bundle `src/index.ts` with Remotion's bundler against the motion cache, select the
 * composition with the props, render every frame in Remotion's headless browser and encode
 * H.264 (yuv420p; frames drawn on the GPU and encoded with VideoToolbox when it is the machine's
 * encoder, see `remotionHardware`, recorded as `gl`; else libx264 CRF 18; recorded as `encoder`)
 * with an AAC track (silent when the composition has no audio, since
 * feeds expect one). Checks the file: duration within one frame of the composition, frame size
 * equal to the composition's, no black stretch (the `social-9x16` black thresholds), audio
 * present, and the sound is that of the files the props name (`soundSourceCheck`). Every asset
 * of the props the composition renders with (the props file over its default props) is a parent
 * of the render (`playedAssets`), so the rights log traces a delivered render to its sources; a
 * render with none is the code's own work (`motionRights`).
 */
export const motionRender: ToolRun = async (input) => {
  const deliverable = String(input.values['deliverable']);
  if (!DELIVERABLE_NAME.test(deliverable)) {
    throw new ToolFailure(
      `"${deliverable}" is not a deliverable name`,
      'use lowercase letters, digits and -, such as title-card',
    );
  }
  const cacheDir = motionDir();
  requireMotion(cacheDir, 'render');
  const code = motionCode(input.projectDir, String(input.values['code']));
  const props = readProps(input.projectDir, value(input, 'props'));
  const where = `--props ${value(input, 'props') ?? ''}`;
  // The assets the props file names; a wrong path fails here, before the bundle.
  const named = propsAssets(input.projectDir, props, where);
  const id = String(input.values['composition']);
  const limits = socialThresholds(input.settings);
  const bundler = await loadMotionPackage<Bundler>(cacheDir, '@remotion/bundler');
  const renderer = await loadMotionPackage<Renderer>(cacheDir, '@remotion/renderer');

  const serveUrl = await remotionStep(cacheDir, () =>
    bundler
      .bundle({
        entryPoint: join(code.dir, RENDER_ENTRY),
        rootDir: code.dir,
        outDir: join(input.outDir, 'bundle'),
        enableCaching: false,
        onProgress: () => {},
      })
      .catch((error: unknown) => {
        throw new ToolFailure(
          `the motion code in ${code.path} does not bundle: ${message(error)}`,
          `fix the code (the entry is ${RENDER_ENTRY}), then run the command again; mycs run motion.preview shows build errors faster`,
        );
      }),
  );
  const inputProps = props ?? {};
  const composition = await remotionStep(cacheDir, () =>
    renderer.selectComposition({ serveUrl, id, inputProps, logLevel: 'error' }),
  ).catch((error: unknown) => {
    throw new ToolFailure(
      `no composition "${id}" to render in ${code.path}: ${message(error)}`,
      'pass --composition with an id from src/compositions.tsx',
    );
  });
  const parents = playedAssets(input.projectDir, props, composition.props, where, id);
  const out = join(input.outDir, 'motion.mp4');
  const media = await serveProjectMedia(input.projectDir);
  const concurrency = renderConcurrency(hostFacts());
  const render = (encode: Record<string, unknown>) => {
    let reported = -1;
    return remotionStep(cacheDir, () =>
      renderer.renderMedia({
        composition,
        serveUrl,
        inputProps,
        envVariables: { [MEDIA_BASE_ENV]: media.base },
        codec: 'h264',
        ...encode,
        pixelFormat: 'yuv420p',
        enforceAudioTrack: true,
        concurrency,
        offthreadVideoCacheSizeInBytes: RENDER_FRAME_CACHE_BYTES,
        outputLocation: out,
        overwrite: true,
        logLevel: 'error',
        onProgress: ({ progress }: { progress: number }) => {
          // One stderr line per 10%, so a long render shows that it moves.
          const step = Math.floor(progress * 10);
          if (step > reported) {
            reported = step;
            process.stderr.write(`motion.render: ${step * 10}%\n`);
          }
        },
      }),
    );
  };
  const failed = (error: unknown) =>
    new ToolFailure(
      `the render of "${id}" failed: ${message(error)}`,
      'fix the composition (a frame threw, or a file did not load: give media as projectFile("<path of an asset record>")); mycs run motion.preview shows it on the studio page first',
    );
  const software = { crf: CRF, hardwareAcceleration: 'disable' };
  const chosen = chooseH264({ home: input.home, setting: input.settings.video_encoder });
  const hardware = remotionHardware(chosen.name, composition);
  let encoder: EncoderUsed;
  let encodeSettings: Record<string, unknown>;
  try {
    if (hardware === undefined) {
      await render(software).catch((error: unknown) => {
        throw failed(error);
      });
      encoder =
        chosen.reason === undefined
          ? { name: 'libx264', fallback: `Remotion has no hardware encode for ${chosen.name}` }
          : { name: 'libx264', fallback: chosen.reason };
      encodeSettings = { crf: CRF };
    } else {
      try {
        await render(hardware);
        encoder = { name: chosen.name };
        encodeSettings = { video_bitrate: hardware['videoBitrate'], gl: HARDWARE_GL };
      } catch (error) {
        // A frame that throws fails in software too; only a GPU failure is worth the retry.
        await render(software).catch((again: unknown) => {
          throw failed(again);
        });
        encoder = { name: 'libx264', fallback: `the hardware render failed: ${message(error)}` };
        encodeSettings = { crf: CRF };
      }
    }
  } finally {
    media.stop();
  }

  const made = await probeMedia(out);
  const analysis = await analyzeMedia(out, made, limits);
  const size = `${composition.width}x${composition.height}`;
  const found = made.video === undefined ? undefined : `${made.video.width}x${made.video.height}`;
  const sound = await soundSourceCheck({
    projectDir: input.projectDir,
    file: out,
    made,
    loudness: analysis.loudness,
    named,
    parents,
    given: props,
    played: composition.props,
  });
  const checks: ToolCheckResult[] = [
    durationCheck(made.duration_s, composition),
    found === undefined
      ? notRun('size', 'no video stream')
      : {
          name: 'size',
          metric: 'pixels',
          value: found,
          threshold: size,
          verdict: found === size ? 'pass' : 'fail',
        },
    stretchCheck('black_frames', 'black', analysis.black, 'no video stream'),
    made.audio === undefined
      ? { name: 'audio', verdict: 'fail', evidence: 'no audio stream in the render' }
      : {
          name: 'audio',
          value: `${made.audio.codec} ${made.audio.sample_rate} Hz`,
          verdict: 'pass',
          ...(analysis.loudness?.integrated_lufs === '-inf'
            ? { evidence: 'a silent track: the composition has no sound' }
            : {}),
        },
    sound,
  ];
  const source = sourceHash(code.dir);
  return {
    file: out,
    settings: {
      composition: id,
      code: code.path,
      props: props ?? null,
      width: composition.width,
      height: composition.height,
      fps: composition.fps,
      duration_in_frames: composition.durationInFrames,
      source_hash: source.hash,
      codec: 'h264',
      ...encodeSettings,
      ...encoderSettings(encoder),
    },
    checks,
    parents,
    ...motionRights(code, parents),
    version: deliverable,
  };
};
