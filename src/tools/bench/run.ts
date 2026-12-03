import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type BenchResult,
  type MachineProfile,
  throughputKnee,
} from '../../core/machine-profile.js';
import { contentTypeOf } from '../../core/content-type.js';
import { initProject } from '../../core/project-folder.js';
import type { AssetRecord } from '../../core/schema/asset.js';
import { newAssetId } from '../../core/schema/ids.js';
import type { LoadedSettings } from '../../core/settings/schema.js';
import type { ToolRunInput } from '../../core/tools/contract.js';
import { runMedia } from '../ffmpeg.js';
import type { BenchContext, BenchRow, Measured, RowResult } from './rows.js';

/**
 * The most side-by-side jobs the pool measurement tries.
 */
export const POOL_MAX_JOBS = 4;

/**
 * What `runBench` needs: the studio home and settings, the sample length, the rows (and the ids
 * to run, all when empty), whether to measure the job pool with the `cut` row, the ffmpeg
 * version line, the scaffold writer for the Remotion row, and, for tests, the sample maker and
 * the clock.
 */
export interface BenchOptions {
  home: string;
  settings: LoadedSettings;
  seconds: number;
  rows: readonly BenchRow[];
  only: readonly string[];
  pool: boolean;
  ffmpeg: string;
  scaffoldMotion: BenchContext['scaffoldMotion'];
  makeSamples?: (dir: string, seconds: number) => Promise<BenchContext['samples']>;
  now?: () => Date;
  onRow?: (result: BenchResult) => void;
}

/**
 * Makes the bench samples with ffmpeg's test sources (no download): `landscape.mp4`, 1920x1080
 * at 30 fps, H.264 at high quality with a tone, as a camera file; `vertical.mov`, 1080x1920 at
 * 30 fps, ProRes 422 with PCM sound, as an intermediate clip.
 */
export async function makeSamples(dir: string, seconds: number): Promise<BenchContext['samples']> {
  const landscape = join(dir, 'landscape.mp4');
  const vertical = join(dir, 'vertical.mov');
  const sources = (size: string) => [
    ...['-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=30:duration=${seconds}`],
    ...['-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${seconds}`],
  ];
  // Tagged BT.709, as HD camera files are: an untagged file makes encoders guess the colours.
  const bt709 = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
  await runMedia('ffmpeg', [
    ...['-v', 'error', '-y', ...sources('1920x1080')],
    ...['-c:v', 'libx264', '-crf', '12', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', ...bt709],
    ...['-c:a', 'aac', '-b:a', '192k', '-shortest', landscape],
  ]);
  await runMedia('ffmpeg', [
    ...['-v', 'error', '-y', ...sources('1080x1920')],
    ...['-c:v', 'prores_ks', '-profile:v', '2', '-pix_fmt', 'yuv422p10le', ...bt709],
    ...['-c:a', 'pcm_s16le', '-shortest', vertical],
  ]);
  return { landscape, vertical };
}

/**
 * The SSIM of video `a` against video `b`, from ffmpeg's `ssim` filter (its `All:` value).
 */
export async function ssimOf(a: string, b: string): Promise<number> {
  const { stderr } = await runMedia('ffmpeg', [
    ...['-hide_banner', '-nostats', '-i', a, '-i', b],
    ...['-lavfi', '[0:v][1:v]ssim', '-f', 'null', '-'],
  ]);
  const value = /All:([\d.]+)/.exec(stderr)?.[1];
  if (value === undefined) throw new Error(`ffmpeg printed no SSIM for ${a} against ${b}`);
  return Number(Number(value).toFixed(4));
}

/**
 * Rounds seconds to milliseconds.
 */
function ms(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
}

/**
 * Runs one row and turns its result into a profile row; a row that throws is recorded with its
 * error, never as a measurement.
 */
async function measureRow(row: BenchRow, context: BenchContext): Promise<BenchResult> {
  let result: RowResult;
  try {
    result = await row.run(context);
  } catch (error) {
    return {
      id: row.id,
      label: row.label,
      gpu: null,
      cpu: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  if ('skipped' in result) {
    return { id: row.id, label: row.label, gpu: null, cpu: null, skipped: result.skipped };
  }
  const round = (measured: Measured | null) =>
    measured === null ? null : { ...measured, seconds: ms(measured.seconds) };
  return {
    id: row.id,
    label: row.label,
    gpu: round(result.gpu),
    cpu: round(result.cpu),
    ...(result.note === undefined ? {} : { note: result.note }),
  };
}

/**
 * Measures the job pool: the row's job (one GPU-path run of the step) 1 to `POOL_MAX_JOBS` times
 * side by side, the wall clock of each batch, and the job count where throughput stops rising.
 */
export async function measurePool(
  job: (context: BenchContext) => Promise<unknown>,
  context: BenchContext,
): Promise<NonNullable<MachineProfile['pool']>> {
  const runs: { jobs: number; seconds: number }[] = [];
  for (let jobs = 1; jobs <= POOL_MAX_JOBS; jobs++) {
    const { seconds } = await context.time(() =>
      Promise.all(Array.from({ length: jobs }, () => job(context))),
    );
    runs.push({ jobs, seconds: ms(seconds) });
  }
  return { jobs: throughputKnee(runs), runs };
}

/**
 * Runs `mycs bench`: makes the samples in a scratch folder, measures each row (the GPU path, then
 * the forced CPU path: the setting `video_encoder: software`), measures the job pool, and returns
 * the machine profile. The analysis passes get the decode that measured faster. The scratch
 * folder is removed at the end.
 */
export async function runBench(options: BenchOptions): Promise<MachineProfile> {
  const scratch = mkdtempSync(join(tmpdir(), 'mycs-bench-'));
  try {
    const projectDir = join(scratch, 'project');
    mkdirSync(projectDir);
    initProject(projectDir);
    mkdirSync(join(projectDir, 'work'), { recursive: true });
    mkdirSync(join(projectDir, 'sources'), { recursive: true });
    const samples = await (options.makeSamples ?? makeSamples)(
      join(projectDir, 'sources'),
      options.seconds,
    );
    const record = (file: string, id: string | undefined): AssetRecord => ({
      v: 1,
      id: id ?? newAssetId(),
      path: file.slice(projectDir.length + 1),
      // The model rows pass PNG frames and sound files; the video rows pass the samples.
      type: contentTypeOf(file).startsWith('image/')
        ? 'image'
        : contentTypeOf(file).startsWith('audio/')
          ? 'audio'
          : 'video',
      hash: `sha256:${'0'.repeat(64)}`,
      parents: [],
      made: { tool: 'bench', deterministic: true },
      cost_usd: 0,
      rights: { source: null, licence: 'own', ai_made: false, people: [] },
    });
    const context: BenchContext = {
      home: options.home,
      gpu: { ...options.settings, video_encoder: 'auto' },
      cpu: { ...options.settings, video_encoder: 'software' },
      projectDir,
      samples,
      seconds: options.seconds,
      input: (settings, values, assets): ToolRunInput => ({
        projectDir,
        run: 'bench',
        values,
        assets: Object.fromEntries(
          Object.entries(assets).map(([name, { file, id }]) => [
            name,
            { file, record: record(file, id) },
          ]),
        ),
        outDir: mkdtempSync(join(scratch, 'out-')),
        settings,
        home: options.home,
      }),
      time: async (step) => {
        const started = performance.now();
        const value = await step();
        return { seconds: (performance.now() - started) / 1000, value };
      },
      ssim: ssimOf,
      scaffoldMotion: options.scaffoldMotion,
    };
    const wanted = (id: string) => options.only.length === 0 || options.only.includes(id);
    const rows: BenchResult[] = [];
    for (const row of options.rows) {
      if (!wanted(row.id)) continue;
      const result = await measureRow(row, context);
      rows.push(result);
      options.onRow?.(result);
    }
    // The pool is measured with the first row that has a job (the cut), unless that row failed.
    const poolRow = options.rows.find((row) => row.job !== undefined);
    const poolRowFailed = rows.some(
      (row) => row.id === poolRow?.id && (row.error !== undefined || row.gpu === null),
    );
    const pool =
      options.pool && poolRow?.job !== undefined && !poolRowFailed
        ? await measurePool(poolRow.job, context)
        : null;
    const analysis = rows.find((row) => row.id === 'decode.analysis');
    const vtFaster =
      analysis?.gpu != null &&
      analysis.cpu != null &&
      analysis.gpu.seconds < analysis.cpu.seconds * 0.95;
    return {
      measured_at: (options.now ?? (() => new Date()))().toISOString(),
      ffmpeg: options.ffmpeg,
      platform: process.platform,
      arch: process.arch,
      cpu: cpus()[0]?.model ?? 'unknown',
      sample_s: options.seconds,
      rows,
      pool,
      analysis_decode: vtFaster ? 'videotoolbox' : 'software',
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
