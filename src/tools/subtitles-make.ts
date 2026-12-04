import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type ToolCheckResult,
  ToolFailure,
  type ToolRun,
  type ToolRunInput,
} from '../core/tools/contract.js';
import { probeMedia } from './ffmpeg.js';
import { round3 } from './measure.js';
import { cueProblems, cuesFrom, parseSubtitles, toSrt, toVtt } from './subtitles.js';

/**
 * A subtitle file format the studio writes and delivers.
 */
export type SubtitleFormat = 'srt' | 'vtt';

/**
 * The two checks of a subtitle file, read back as a player reads it: `decodes` (the cues
 * parse) and `spec` (in order, none overlapping, each with text, and with `video`, none past
 * the end of the video). `cues` is the number of cues read back.
 */
export async function subtitleChecks(
  file: string,
  format: SubtitleFormat,
  video: ToolRunInput['assets'][string] | undefined,
): Promise<{ decodes: ToolCheckResult; spec: ToolCheckResult; cues: number }> {
  const duration = video === undefined ? undefined : (await probeMedia(video.file)).duration_s;
  let read: ReturnType<typeof parseSubtitles> | undefined;
  let error = '';
  try {
    read = parseSubtitles(readFileSync(file, 'utf8'));
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  }
  const problems = read === undefined ? [] : cueProblems(read, duration);
  return {
    cues: read?.length ?? 0,
    decodes:
      read === undefined
        ? { name: 'decodes', verdict: 'fail', evidence: error }
        : {
            name: 'decodes',
            verdict: 'pass',
            value: read.length,
            evidence: `${read.length} cues read back from the ${format} file`,
          },
    spec: {
      name: 'spec',
      metric: 'problems',
      value: problems.length,
      threshold: 0,
      verdict: read !== undefined && problems.length === 0 ? 'pass' : 'fail',
      evidence:
        problems.length === 0
          ? `cues in order, none overlapping, each with text${duration === undefined ? '' : `, all within the ${round3(duration)} s video`}`
          : problems.join('; '),
    },
  };
}

/**
 * `subtitles.make`: writes the cues of a transcript or a caption plan as an SRT or VTT file and
 * records it as the next version of `--deliverable`. The subtitles are made before the final
 * gate, so the user reads the exact text that ships; `deliver.file --kind subtitles` ships this
 * file as it is. The transcript stays an input: its own checks (how much of its source has
 * speech) do not become checks of the subtitles. Checks: `decodes` and `spec` (see
 * `subtitleChecks`).
 */
export const subtitlesMake: ToolRun = async (input) => {
  const source = input.assets['source'];
  if (source === undefined) throw new Error('the source input is required');
  if (source.record.type !== 'text') {
    throw new ToolFailure(
      `--source needs a transcript or caption plan; ${source.record.id} is ${source.record.type}`,
      'pass the asset_id of a speech.transcribe transcript or a captions.make plan',
    );
  }
  const format = String(input.values['format']);
  if (format !== 'srt' && format !== 'vtt') {
    throw new ToolFailure(`--format ${format} is not srt or vtt`, 'use --format srt|vtt');
  }
  const cues = cuesFrom(JSON.parse(readFileSync(source.file, 'utf8')));
  const file = join(input.outDir, `subtitles.${format}`);
  writeFileSync(file, format === 'srt' ? toSrt(cues) : toVtt(cues));
  const checks = await subtitleChecks(file, format, input.assets['video']);
  return {
    file,
    checks: [checks.decodes, checks.spec],
    settings: { format, cues: cues.length },
    version: String(input.values['deliverable']),
  };
};
