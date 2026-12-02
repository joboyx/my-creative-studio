import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findInstalledFile } from '../core/installed-file.js';
import { type Transcript, transcript } from '../core/schema/transcript.js';
import { valid } from '../core/tools/assets.js';
import { type ToolCheckResult, ToolFailure, type ToolRun } from '../core/tools/contract.js';
import { spawnTool } from './children.js';

/**
 * The pinned Python packages and Python version of the speech-to-text helper. uv caches them, so
 * only the first run downloads them. PyAV is pinned too: PyAV 19 removed an `av.open()` option
 * that faster-whisper 1.2.1 passes.
 */
export const SPEECH_PYTHON = {
  python: '3.12',
  packages: ['faster-whisper==1.2.1', 'av==18.1.1'],
} as const;

/**
 * The share of the source that the transcript segments must cover for the `covers-source` check
 * to pass. Speech with normal pauses covers far more; a source with little speech (music, a
 * silent film) fails, so the agent learns the transcript has little to cut or caption.
 */
export const MIN_SPEECH_COVERAGE = 0.5;

/*
 * The last word may end a little after the decoded audio, from the rounding of word times to
 * milliseconds and the model's time steps (20 ms).
 */
const END_TOLERANCE_S = 0.1;

/**
 * One request to the speech-to-text helper.
 */
export interface TranscribeRequest {
  /**
   * The absolute path of the audio or video file.
   */
  media: string;
  /**
   * The absolute path of the transcript JSON file to write.
   */
  out: string;
  /**
   * The faster-whisper model name, such as `small`.
   */
  model: string;
  /**
   * The language code of the speech; detected when not given.
   */
  language?: string;
}

/**
 * Runs the speech-to-text helper: it writes the transcript JSON to `request.out`, or throws.
 * The shipped runner starts `python/transcribe.py` through uv; the test bundle passes a fake one.
 */
export type TranscribeRunner = (request: TranscribeRequest) => Promise<void>;

/**
 * Makes the `speech.transcribe` tool around a runner: it checks that the source is video or
 * audio, runs the helper, checks the transcript against its schema and measures `covers-source`.
 */
export function makeTranscribe(runner: TranscribeRunner): ToolRun {
  return async ({ values, assets, outDir }) => {
    const source = assets['source'];
    if (source === undefined) throw new Error('the source input is required');
    if (source.record.type !== 'video' && source.record.type !== 'audio') {
      throw new ToolFailure(
        `speech.transcribe needs a video or audio asset; ${source.record.id} is ${source.record.type}`,
        'pass the asset_id of a video or audio file',
      );
    }
    const file = join(outDir, 'transcript.json');
    const language = values['language'];
    await runner({
      media: source.file,
      out: file,
      model: String(values['model']),
      ...(language === undefined ? {} : { language: String(language) }),
    });
    const parsed = valid(
      transcript,
      'transcript from the speech-to-text helper',
      JSON.parse(readFileSync(file, 'utf8')),
    );
    return { file, checks: [coversSource(parsed)] };
  };
}

/**
 * The `covers-source` check: it passes when the last word ends within the source duration and
 * the segments cover at least `MIN_SPEECH_COVERAGE` of the source. The value is the covered
 * share.
 */
export function coversSource(text: Transcript): ToolCheckResult {
  const duration = text.duration_s;
  const lastEnd = text.segments
    .flatMap((segment) => segment.words)
    .reduce<number | undefined>((end, word) => Math.max(end ?? 0, word.end), undefined);
  const coverage = coveredSeconds(text) / duration;
  const inside = lastEnd !== undefined && lastEnd <= duration + END_TOLERANCE_S;
  const percent = `${Math.round(coverage * 100)}%`;
  return {
    name: 'covers-source',
    metric: 'speech_coverage',
    value: Math.round(coverage * 100) / 100,
    threshold: MIN_SPEECH_COVERAGE,
    verdict: inside && coverage >= MIN_SPEECH_COVERAGE ? 'pass' : 'fail',
    evidence:
      lastEnd === undefined
        ? `no words in ${duration} s of source`
        : `last word ends at ${lastEnd} s of ${duration} s; segments cover ${percent} of the source`,
  };
}

// The seconds of the source inside at least one segment; overlapping segments count once.
function coveredSeconds(text: Transcript): number {
  const spans = text.segments
    .map((segment) => [segment.start, Math.min(segment.end, text.duration_s)] as const)
    .sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let reached = 0;
  for (const [start, end] of spans) {
    if (end > reached) {
      covered += end - Math.max(start, reached);
      reached = end;
    }
  }
  return covered;
}

/**
 * The shipped runner: `uv run --no-project --python 3.12 --with faster-whisper==… python
 * python/transcribe.py …`, on the CPU with int8. `--no-project` keeps uv from reading a
 * pyproject.toml in the user's project folder. The helper's stdout and stderr (the model
 * download notice, uv's install lines) go to the CLI's stderr, so stdout keeps only the contract
 * line. A missing uv is a ToolFailure with the install hint. uv and the Python it starts stop
 * with mycs (see `spawnTool`).
 */
export const uvRunner: TranscribeRunner = async ({ media, out, model, language }) => {
  const script = findInstalledFile(import.meta.url, join('python', 'transcribe.py'));
  const args = [
    'run',
    '--no-project',
    '--python',
    SPEECH_PYTHON.python,
    ...SPEECH_PYTHON.packages.flatMap((pkg) => ['--with', pkg]),
    'python',
    script,
    media,
    '--out',
    out,
    '--model',
    model,
    ...(language === undefined ? [] : ['--language', language]),
  ];
  await new Promise<void>((resolve, reject) => {
    const child = spawnTool('uv', args);
    child.stdout.pipe(process.stderr, { end: false });
    let tail = '';
    child.stderr.on('data', (chunk: Buffer) => {
      process.stderr.write(chunk);
      tail = (tail + chunk.toString('utf8')).slice(-4000);
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      reject(
        error.code === 'ENOENT'
          ? new ToolFailure(
              'uv is not installed: speech.transcribe runs faster-whisper through uv',
              'install uv (https://docs.astral.sh/uv/getting-started/installation/); mycs doctor prints the install command for this machine',
            )
          : error,
      );
    });
    child.on('close', (code) => {
      if (code === 0) resolve();
      else {
        const last = tail.trim().split('\n').at(-1) ?? '';
        reject(
          new ToolFailure(
            `speech to text failed (exit ${String(code)}): ${last}`,
            'check that the source has an audio track; the lines above on stderr show the full error',
          ),
        );
      }
    });
  });
};

/**
 * The `speech.transcribe` tool users run.
 */
export const transcribeTool: ToolRun = makeTranscribe(uvRunner);
