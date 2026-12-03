import type { LoadedSettings } from '../../core/settings/schema.js';
import type { ToolRunInput } from '../../core/tools/contract.js';

/**
 * One measured path of a bench row: the wall clock in seconds, the output size in bytes, its
 * SSIM against the row's reference (see `BenchRow`), and the device that did the work.
 */
export interface Measured {
  /**
   * Wall clock in seconds.
   */
  seconds: number;
  /**
   * The size of the output file in bytes, when the step writes one.
   */
  bytes?: number;
  /**
   * SSIM (0 to 1) against the row's reference, when it has one.
   */
  ssim?: number;
  /**
   * The device or encoder that did the work, such as `videotoolbox` or `libx264`.
   */
  device: string;
}

/**
 * What a bench row measured: the GPU path and the forced CPU path (null for a path the step does
 * not have, with the reason in `note`), or why the whole row was skipped.
 */
export type RowResult =
  { gpu: Measured | null; cpu: Measured | null; note?: string } | { skipped: string };

/**
 * What every bench row gets: the studio home, the settings of the GPU path (`gpu`: the user's
 * settings) and of the forced CPU path (`cpu`: hardware video off), a scratch project, the
 * generated samples (`landscape`: 1920x1080 H.264 with sound, as a camera file; `vertical`:
 * 1080x1920 ProRes with PCM sound, as an intermediate clip), their length in seconds, and helpers.
 */
export interface BenchContext {
  home: string;
  gpu: LoadedSettings;
  cpu: LoadedSettings;
  projectDir: string;
  samples: { landscape: string; vertical: string };
  seconds: number;
  /**
   * A tool input in the scratch project: `assets` maps each asset input to a file (and an asset
   * id, when the tool must find the record in the project), with an empty output folder.
   */
  input: (
    settings: LoadedSettings,
    values: ToolRunInput['values'],
    assets: Record<string, { file: string; id?: string }>,
  ) => ToolRunInput;
  /**
   * Runs `step` and returns its wall clock in seconds and its value.
   */
  time: <T>(step: () => Promise<T>) => Promise<{ seconds: number; value: T }>;
  /**
   * The SSIM of video `a` against video `b` (the same frame size).
   */
  ssim: (a: string, b: string) => Promise<number>;
  /**
   * Writes the shipped Remotion scaffold into `work/motion/<name>/` of a project and returns the
   * folder relative to it (`mycs motion init`).
   */
  scaffoldMotion: (projectDir: string, name: string) => string;
}

/**
 * One heavy step that `mycs bench` measures. `run` measures the GPU path and the forced CPU path
 * of the step on the samples. The SSIM reference of a pure encode row is the source sample; of a
 * tool row it is the CPU path's output (how close the GPU path comes to it).
 */
export interface BenchRow {
  id: string;
  label: string;
  run: (context: BenchContext) => Promise<RowResult>;
  /**
   * One GPU-path run of the step, for the job pool measurement (the `cut` row has one).
   */
  job?: (context: BenchContext) => Promise<unknown>;
}

const registered: BenchRow[] = [];

/**
 * Adds a bench row: the hook for steps outside the video tools (speech to text, image models,
 * stems, face tracking). A row id is unique; registering an id again replaces the row.
 */
export function registerBenchRow(row: BenchRow): void {
  const at = registered.findIndex((known) => known.id === row.id);
  if (at === -1) registered.push(row);
  else registered[at] = row;
}

/**
 * The rows that `registerBenchRow` added, in order.
 */
export function registeredBenchRows(): readonly BenchRow[] {
  return registered;
}
