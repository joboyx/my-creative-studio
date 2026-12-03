import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Device, devicesHere } from '../core/devices.js';
import { findInstalledFile } from '../core/installed-file.js';
import { valid } from '../core/tools/assets.js';
import { type ToolCheckResult, ToolFailure, type ToolRun } from '../core/tools/contract.js';
import { DELIVERABLE_NAME } from '../core/versions.js';
import { encodeVideo, encoderSettings, stepAudio, stepOutput } from './encode.js';
import { makePreview } from './preview.js';
import { probeMedia, runMedia } from './ffmpeg.js';
import { numberValue } from './inputs.js';
import { carriedAudioCheck, notRun, round3 } from './measure.js';
import { socialThresholds } from './profile.js';
import { detectCuts } from './scene-detect.js';
import {
  type SafeZone,
  type SubjectFile,
  cropAt,
  cropSize,
  mainSubject,
  pathAt,
  smoothPath,
  subjectFile,
  subjectInFrame,
} from './subject-path.js';
import { type UvPython, runHelper, uvArgs, uvMissing } from './helper.js';
import { type EngineUsed, engineSettings, toolDevice } from './engine.js';
import { VisionUnavailable, buildVisionHelper, runVisionHelper } from './vision-subjects.js';

/**
 * The pinned Python packages of the subject finder: OpenCV with its contrib modules (the
 * saliency module), headless.
 */
export const SUBJECTS_PYTHON: UvPython = {
  python: '3.12',
  packages: ['opencv-contrib-python-headless==4.12.0.88'],
};

/**
 * The output size of each aspect `video.reframe` makes, 1080 pixels wide.
 */
export const REFRAME_SIZES: Record<string, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
};

/**
 * The share of sampled frames whose main subject must sit in the safe zone for
 * `subject_in_frame` to pass.
 */
export const SUBJECT_IN_FRAME_MIN = 0.9;

/**
 * The margins of a square or 4:5 feed post, as fractions of the frame: a light 5% on each side,
 * since a feed covers less of those than of a 9:16 frame.
 */
const FEED_SAFE: SafeZone = { top: 0.05, bottom: 0.05, left: 0.05, right: 0.05 };

/**
 * One request to the subject finder.
 */
export interface SubjectsRequest {
  /**
   * The absolute path of the video.
   */
  video: string;
  /**
   * The absolute path of the subjects JSON to write.
   */
  out: string;
  /**
   * The frames analysed per second.
   */
  fps: number;
  /**
   * The device to run on: `mps` tries Apple Vision first, `cpu` runs OpenCV.
   */
  device: Device;
  /**
   * The studio home, where the compiled Vision helper is cached.
   */
  home: string;
}

/**
 * Runs the subject finder: it writes the subjects JSON to `request.out` and returns what it ran
 * on, or throws. The shipped runner is `findSubjects`; the test bundle passes a fake one.
 */
export type SubjectsRunner = (request: SubjectsRequest) => Promise<EngineUsed>;

/**
 * One path of the subject finder: it writes the subjects JSON to `request.out`, or throws.
 */
export type SubjectsPath = (request: SubjectsRequest) => Promise<void>;

/**
 * The devices video.reframe has a path for: Apple Vision on Apple silicon (`mps`), and OpenCV on
 * the CPU.
 */
export const REFRAME_DEVICES: readonly Device[] = ['mps', 'cpu'];

/**
 * Makes the subject finder from its two paths: on `mps` the Apple Vision path first, and OpenCV
 * when Vision cannot run here (it throws VisionUnavailable: no swiftc, a failed compile, a video
 * AVFoundation cannot read), with the reason in the engine record; on `cpu` OpenCV only. Any
 * other error stops the run.
 */
export function makeSubjectsRunner(paths: {
  vision: SubjectsPath;
  opencv: SubjectsPath;
}): SubjectsRunner {
  return async (request) => {
    let reason: string | undefined;
    if (request.device === 'mps') {
      try {
        await paths.vision(request);
        return { backend: 'apple-vision', device: 'mps' };
      } catch (error) {
        if (!(error instanceof VisionUnavailable)) throw error;
        reason = error.message;
        process.stderr.write(`video.reframe: ${reason}; finding subjects with OpenCV instead\n`);
      }
    }
    await paths.opencv(request);
    return { backend: 'opencv', device: 'cpu', ...(reason === undefined ? {} : { reason }) };
  };
}

/**
 * The OpenCV path: Haar faces, HOG people and spectral-residual saliency, in
 * `python/subjects.py` through uv.
 */
export const uvSubjects: SubjectsPath = ({ video, out, fps }) =>
  runHelper(
    'uv',
    uvArgs(SUBJECTS_PYTHON, findInstalledFile(import.meta.url, join('python', 'subjects.py')), [
      video,
      '--out',
      out,
      '--fps',
      String(fps),
    ]),
    {
      missing: () => uvMissing('video.reframe runs OpenCV through uv'),
      failed: (code, last) =>
        new ToolFailure(
          `the subject finder failed (exit ${String(code)}): ${last}`,
          'check that the source is a video OpenCV can read; the lines above on stderr show the full error',
        ),
    },
  );

/**
 * The shipped subject finder: Apple Vision through the compiled Swift helper on Apple silicon,
 * OpenCV through uv elsewhere and as the fallback.
 */
export const findSubjects: SubjectsRunner = makeSubjectsRunner({
  vision: async ({ video, out, fps, home }) =>
    runVisionHelper(await buildVisionHelper(home), video, out, fps),
  opencv: uvSubjects,
});

/**
 * Escapes a file path for a filter option value: `\` as `/`, and `:` and `'` with a backslash.
 */
export function filterPath(path: string): string {
  return path.replaceAll('\\', '/').replaceAll(':', '\\:').replaceAll("'", "\\'");
}

/**
 * The `sendcmd` script that moves the crop window: one line per output frame where the window
 * moves, `<t> crop x <x>, crop y <y>;`.
 */
export function cropCommands(
  frames: number,
  fps: number,
  windowAt: (t: number) => { x: number; y: number },
): { script: string; first: { x: number; y: number } } {
  const lines: string[] = [];
  const first = windowAt(0);
  let last = first;
  for (let frame = 1; frame < frames; frame++) {
    const t = frame / fps;
    const at = windowAt(t);
    if (at.x === last.x && at.y === last.y) continue;
    lines.push(`${t.toFixed(4)} crop x ${at.x}, crop y ${at.y};`);
    last = at;
  }
  return { script: `${lines.join('\n')}\n`, first };
}

/**
 * Makes the `video.reframe` tool around a subject finder: it finds the main subject of sampled
 * frames (the largest face, else the largest person, else the most eye-catching area), smooths
 * its path (a centred moving average over `smooth` seconds, the pan speed capped at `max_pan`
 * frame widths per second, both restarting at each hard cut), and moves the largest crop window
 * of the aspect along it, the subject at the centre of the safe zone (the `social-9x16` margins
 * for 9:16, 5% for 1:1 and 4:5), scaled to 1080 wide (H.264 and AAC, faststart). With
 * `deliverable` the output is also the next version of that deliverable. Checks: duration within
 * one frame of the source, size, `subject_in_frame` (the share of sampled frames whose main
 * subject centre sits in the safe zone of the crop, at least 0.9) and audio. The subjects are
 * found on Apple Vision on Apple silicon, else with OpenCV; the settings name the backend.
 */
export function makeReframe(
  runner: SubjectsRunner,
  devices: () => readonly Device[] = devicesHere,
): ToolRun {
  return async (input) => {
    const source = input.assets['source'];
    if (source === undefined) throw new Error('the source input is required');
    const aspect = String(input.values['aspect']);
    const size = REFRAME_SIZES[aspect];
    if (size === undefined) {
      throw new ToolFailure(
        `--aspect ${aspect} is not supported`,
        `use --aspect ${Object.keys(REFRAME_SIZES).join('|')}`,
      );
    }
    const deliverable = input.values['deliverable'];
    if (deliverable !== undefined && !DELIVERABLE_NAME.test(String(deliverable))) {
      throw new ToolFailure(
        `"${String(deliverable)}" is not a deliverable name`,
        'use lowercase letters, digits and -, such as cut-9x16',
      );
    }
    const smooth = numberValue(input, 'smooth');
    const maxPan = numberValue(input, 'max_pan');
    const info = await probeMedia(source.file);
    if (info.video === undefined) {
      throw new ToolFailure('the source has no video stream', 'pass a video asset as --source');
    }
    const frame = { width: info.video.width, height: info.video.height };
    const crop = cropSize(frame, size);
    const limits = socialThresholds(input.settings);
    const safe: SafeZone =
      aspect === '9:16'
        ? {
            top: limits.safe_top,
            bottom: limits.safe_bottom,
            left: limits.safe_left,
            right: limits.safe_right,
          }
        : FEED_SAFE;

    const picked = toolDevice(input, 'video.reframe', devices(), REFRAME_DEVICES);
    const subjectsJson = join(input.outDir, 'subjects.json');
    const tracked = await runner({
      video: source.file,
      out: subjectsJson,
      fps: 4,
      device: picked.device,
      home: input.home,
    });
    const subjects: SubjectFile = valid(
      subjectFile,
      'subjects from the subject finder',
      JSON.parse(readFileSync(subjectsJson, 'utf8')),
    );
    const cuts = (await detectCuts(source.file, 0.3, 0.5)).map((cut) => cut.at);
    const path = smoothPath(subjects, cuts, {
      window_s: smooth,
      max_speed: maxPan * frame.width,
    });
    const windowAt = (t: number) =>
      path.length === 0
        ? cropAt({ x: frame.width / 2, y: frame.height / 2 }, crop, frame, safe)
        : cropAt(pathAt(path, t, cuts), crop, frame, safe);

    const fps = info.video.fps;
    const frames = Math.round(info.duration_s * fps);
    const { script, first } = cropCommands(frames, fps, windowAt);
    const commands = join(input.outDir, 'crop.cmd');
    writeFileSync(commands, script);
    // A window that never moves has no commands, and sendcmd refuses an empty script.
    const moves = script.trim() === '' ? '' : `sendcmd=f='${filterPath(commands)}',`;
    // The reframed video feeds captions or the delivery: an intermediate (see proresIntermediates).
    const out = stepOutput(input, input.outDir, 'reframed', true);
    const used = await encodeVideo(
      input,
      'auto',
      { crf: 18 },
      (args) =>
        runMedia('ffmpeg', [
          ...['-v', 'error', '-y', ...args.input, ...args.decode, '-i', source.file],
          ...['-map', '0:v:0', '-map', '0:a:0?', '-vf', args.chain, ...args.output],
          ...stepAudio(input, true, ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000']),
          ...['-map_metadata', '-1', '-movflags', '+faststart', out],
        ]),
      {
        codec: info.video.codec,
        rotated: info.video.rotation !== undefined,
        intermediate: true,
        steps: [
          // The moving crop takes its window per frame from sendcmd, a CPU filter.
          {
            cpu: `${moves}crop=${crop.w}:${crop.h}:${first.x}:${first.y}`,
          },
          {
            cpu: `scale=${size.width}:${size.height}:flags=lanczos`,
            gpu: `scale_vt=${size.width}:${size.height}`,
          },
          { cpu: 'setsar=1', gpu: 'setsar=1' },
        ],
      },
    );

    const made = await probeMedia(out);
    const preview = await makePreview(input, out, made, input.outDir);
    const inFrame = subjectInFrame(subjects, windowAt, crop, safe);
    const kinds = { face: 0, person: 0, salient: 0, none: 0 };
    for (const sample of subjects.samples) kinds[mainSubject(sample.subjects)?.kind ?? 'none']++;
    const step = 1 / fps;
    const checks: ToolCheckResult[] = [
      {
        name: 'duration',
        metric: 's',
        value: round3(made.duration_s),
        threshold: round3(info.duration_s),
        verdict: Math.abs(made.duration_s - info.duration_s) <= step + 0.001 ? 'pass' : 'fail',
        evidence: 'the length of the source, within one frame',
      },
      made.video === undefined
        ? notRun('size', 'no video stream')
        : {
            name: 'size',
            metric: 'pixels',
            value: `${made.video.width}x${made.video.height}`,
            threshold: `${size.width}x${size.height}`,
            verdict:
              made.video.width === size.width && made.video.height === size.height
                ? 'pass'
                : 'fail',
          },
      {
        name: 'subject_in_frame',
        metric: 'share',
        value: round3(inFrame.share),
        threshold: SUBJECT_IN_FRAME_MIN,
        verdict: inFrame.share >= SUBJECT_IN_FRAME_MIN ? 'pass' : 'fail',
        evidence: `${inFrame.inside} of ${inFrame.total} sampled frames have the main subject's centre in the safe zone of the crop; main subject: face on ${kinds.face}, person on ${kinds.person}, salient area only on ${kinds.salient}, none on ${kinds.none}; ${cuts.length} cuts`,
      },
      carriedAudioCheck(info, made),
    ];
    return {
      file: out,
      ...(preview === undefined ? {} : { preview }),
      checks,
      settings: {
        crop: `${crop.w}x${crop.h}`,
        cuts: cuts.map(round3),
        ...encoderSettings(used),
        ...engineSettings(tracked, picked.reason),
      },
      ...(deliverable === undefined ? {} : { version: String(deliverable) }),
    };
  };
}

/**
 * The `video.reframe` tool users run.
 */
export const videoReframe: ToolRun = makeReframe(findSubjects);
