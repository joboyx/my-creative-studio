import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ToolCheckResult, ToolRun } from '../core/tools/contract.js';
import { analysisDecode } from './encode.js';
import { analyzeMedia, probeMedia } from './ffmpeg.js';
import { sourceFile } from './inputs.js';
import { detectPicture } from './picture.js';
import {
  loudnessCheck,
  notRun,
  round3,
  sizeCheck,
  stretchCheck,
  truePeakCheck,
} from './measure.js';
import { SOCIAL_9X16, socialThresholds } from './profile.js';

/**
 * `video.probe`: measures a video against the `social-9x16` profile. The tool runtime records
 * one new file per run, so the measurements are written as a JSON report (a new asset whose
 * parent is the probed asset) and every check is recorded on that report. The report also holds
 * `picture`: the picture area inside any black bands (see `detectPicture`), null when the video
 * has no video stream or every sampled frame is black. The probed asset
 * keeps its own record and checks unchanged.
 */
export const videoProbe: ToolRun = async (input) => {
  const file = sourceFile(input);
  const limits = socialThresholds(input.settings);
  const info = await probeMedia(file);
  const decode = analysisDecode(input, info.video?.codec);
  const [analysis, picture] = await Promise.all([
    analyzeMedia(file, info, limits, decode),
    info.video === undefined
      ? undefined
      : detectPicture(
          file,
          { start: 0, end: info.duration_s },
          limits.black_pixel_threshold,
          decode,
        ),
  ]);

  const duration = round3(info.duration_s);
  const checks: ToolCheckResult[] = [
    {
      name: 'duration',
      metric: 's',
      value: duration,
      threshold: `≤ ${limits.duration_max_s}`,
      verdict: duration > 0 && duration <= limits.duration_max_s ? 'pass' : 'fail',
    },
    sizeCheck(info, limits),
    info.video === undefined
      ? notRun('fps', 'no video stream')
      : {
          name: 'fps',
          metric: 'fps',
          value: round3(info.video.fps),
          threshold: `${limits.fps_min}–${limits.fps_max}`,
          verdict:
            info.video.fps >= limits.fps_min && info.video.fps <= limits.fps_max ? 'pass' : 'fail',
        },
    stretchCheck('black_frames', 'black', analysis.black, 'no video stream'),
    stretchCheck('frozen_frames', 'frozen', analysis.frozen, 'no video stream'),
    stretchCheck('silence', 'silence', analysis.silence, 'no audio stream'),
    loudnessCheck(analysis.loudness, limits),
    truePeakCheck(analysis.loudness, limits),
  ];

  const report = join(input.outDir, 'probe.json');
  writeFileSync(
    report,
    `${JSON.stringify({ profile: SOCIAL_9X16, thresholds: limits, media: info, picture: picture ?? null, ...analysis, checks }, null, 2)}\n`,
  );
  return { file: report, checks };
};
