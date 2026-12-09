import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { type Device, devicesHere } from '../core/devices.js';
import { findInstalledFile } from '../core/installed-file.js';
import { type Transcript, transcript } from '../core/schema/transcript.js';
import { valid } from '../core/tools/assets.js';
import { type ToolCheckResult, ToolFailure, type ToolRun } from '../core/tools/contract.js';
import { type EngineUsed, engineSettings, readEngine, toolDevice } from './engine.js';
import { type UvPython, runHelper, uvArgs, uvMissing } from './helper.js';

/**
 * The pinned Python packages and Python version of the speech-to-text helper on the CPU and on
 * an NVIDIA GPU (faster-whisper). uv caches them, so only the first run downloads them. PyAV is
 * pinned too: PyAV 19 removed an `av.open()` option that faster-whisper 1.2.1 passes.
 */
export const SPEECH_PYTHON: UvPython = {
  python: '3.12',
  packages: ['faster-whisper==1.2.1', 'av==18.1.1'],
};

/**
 * The packages of the helper on the Apple GPU: MLX Whisper, plus faster-whisper for its voice
 * activity detection (the same one the CPU path uses) and its CPU fallback.
 */
export const SPEECH_MLX_PYTHON: UvPython = {
  python: '3.12',
  packages: [...SPEECH_PYTHON.packages, 'mlx-whisper==0.4.3', 'mlx==0.32.5'],
};

/**
 * The devices speech.transcribe has a path for: faster-whisper on CUDA, MLX Whisper on the Apple
 * GPU, faster-whisper on the CPU.
 */
export const SPEECH_DEVICES: readonly Device[] = ['cuda', 'mps', 'cpu'];

/**
 * The Whisper models the tool takes. `auto` is large-v3-turbo on a GPU and small on the CPU.
 */
export const SPEECH_MODELS = [
  'auto',
  'tiny',
  'base',
  'small',
  'medium',
  'large-v3',
  'large-v3-turbo',
] as const;

/**
 * The share of the source under which the `covers-source` evidence says the source has little
 * speech. Speech with normal pauses covers far more; a source with little speech (music,
 * gameplay, a silent film) still passes, and the note tells the agent the transcript has little
 * to cut or caption.
 */
export const LOW_SPEECH_COVERAGE = 0.5;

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
   * The Whisper model name, such as `small`, or `auto` (the helper picks by the device it uses).
   */
  model: string;
  /**
   * The language code of the speech; detected when not given.
   */
  language?: string;
  /**
   * The device to run on; the helper falls back to the CPU when the GPU path cannot start.
   */
  device: Device;
}

/**
 * Runs the speech-to-text helper: it writes the transcript JSON to `request.out` and returns
 * what it ran on, or throws. The shipped runner starts `python/transcribe.py` through uv; the
 * test bundle passes a fake one.
 */
export type TranscribeRunner = (request: TranscribeRequest) => Promise<EngineUsed>;

/**
 * Makes the `speech.transcribe` tool around a runner and the device list of the machine: it
 * checks that the source is video or audio, picks the device (an NVIDIA or Apple GPU when there
 * is one), runs the helper, checks the transcript against its schema and measures
 * `covers-source`. The record's settings name the backend, device and model used.
 */
export function makeTranscribe(
  runner: TranscribeRunner,
  devices: () => readonly Device[] = devicesHere,
): ToolRun {
  return async (input) => {
    const { values, assets, outDir } = input;
    const source = assets['source'];
    if (source === undefined) throw new Error('the source input is required');
    if (source.record.type !== 'video' && source.record.type !== 'audio') {
      throw new ToolFailure(
        `speech.transcribe needs a video or audio asset; ${source.record.id} is ${source.record.type}`,
        'pass the asset_id of a video or audio file',
      );
    }
    const model = String(values['model']);
    if (!(SPEECH_MODELS as readonly string[]).includes(model)) {
      throw new ToolFailure(
        `speech.transcribe has no model "${model}"`,
        `use one of: ${SPEECH_MODELS.join(', ')}`,
      );
    }
    const picked = toolDevice(input, 'speech.transcribe', devices(), SPEECH_DEVICES);
    const file = join(outDir, 'transcript.json');
    const language = values['language'];
    const used = await runner({
      media: source.file,
      out: file,
      model,
      device: picked.device,
      ...(language === undefined ? {} : { language: String(language) }),
    });
    const parsed = valid(
      transcript,
      'transcript from the speech-to-text helper',
      JSON.parse(readFileSync(file, 'utf8')),
    );
    return {
      file,
      checks: [coversSource(parsed)],
      settings: engineSettings(used, picked.reason),
    };
  };
}

/**
 * The `covers-source` check: it passes when the transcript has words and the last word ends
 * within the source duration. The value is the share of the source the segments cover; a share
 * under `LOW_SPEECH_COVERAGE` does not fail, but the evidence says the source has little speech.
 */
export function coversSource(text: Transcript): ToolCheckResult {
  const duration = text.duration_s;
  const lastEnd = text.segments
    .flatMap((segment) => segment.words)
    .reduce<number | undefined>((end, word) => Math.max(end ?? 0, word.end), undefined);
  const coverage = coveredSeconds(text) / duration;
  const inside = lastEnd !== undefined && lastEnd <= duration + END_TOLERANCE_S;
  const percent = `${Math.round(coverage * 100)}%`;
  const little =
    coverage < LOW_SPEECH_COVERAGE ? '; little speech, so little to cut or caption' : '';
  return {
    name: 'covers-source',
    metric: 'speech_coverage',
    value: Math.round(coverage * 100) / 100,
    verdict: inside ? 'pass' : 'fail',
    evidence:
      lastEnd === undefined
        ? `no words in ${duration} s of source`
        : `last word ends at ${lastEnd} s of ${duration} s; segments cover ${percent} of the source${little}`,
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
 * The uv environment of the helper on a device: MLX Whisper on the Apple GPU, faster-whisper
 * elsewhere.
 */
export function speechPython(device: Device): UvPython {
  return device === 'mps' ? SPEECH_MLX_PYTHON : SPEECH_PYTHON;
}

/**
 * The shipped runner: `uv run --no-project --python 3.12 --with faster-whisper==… python
 * python/transcribe.py … --device <device>`: MLX Whisper on the Apple GPU, faster-whisper on CUDA
 * (float16) or the CPU (int8). `--no-project` keeps uv from reading a pyproject.toml in the
 * user's project folder. The helper's stdout and stderr (the model download notice, uv's install
 * lines) go to the CLI's stderr, so stdout keeps only the contract line. A missing uv is a
 * ToolFailure with the install hint. uv and the Python it starts stop with mycs (see
 * `spawnTool`).
 */
export const uvRunner: TranscribeRunner = async ({ media, out, model, language, device }) => {
  const script = findInstalledFile(import.meta.url, join('python', 'transcribe.py'));
  const engineFile = `${out}.engine.json`;
  const args = [
    media,
    '--out',
    out,
    '--engine-out',
    engineFile,
    '--device',
    device,
    '--model',
    model,
    ...(language === undefined ? [] : ['--language', language]),
  ];
  await runHelper('uv', uvArgs(speechPython(device), script, args), {
    missing: () => uvMissing('speech.transcribe runs Whisper through uv'),
    failed: (code, last) =>
      new ToolFailure(
        `speech to text failed (exit ${String(code)}): ${last}`,
        'check that the source has an audio track; the lines above on stderr show the full error',
      ),
  });
  const used = readEngine(engineFile, 'the speech-to-text helper');
  rmSync(engineFile);
  return used;
};

/**
 * The `speech.transcribe` tool users run.
 */
export const transcribeTool: ToolRun = makeTranscribe(uvRunner);
