import type { Command } from 'commander';
import { runCommand } from '../../core/accel.js';
import {
  type BenchResult,
  type MachineProfile,
  profileFile,
  writeProfile,
} from '../../core/machine-profile.js';
import { loadSettings } from '../../core/settings/load.js';
import { studioHome } from '../../core/settings/home.js';
import { ML_STEPS, mlBenchRows } from '../../tools/bench-ml.js';
import { registerBenchRow, registeredBenchRows } from '../../tools/bench/rows.js';
import { runBench } from '../../tools/bench/run.js';
import { VIDEO_ROWS } from '../../tools/bench/video.js';

// The model steps (speech to text, cutout, upscale, stems, subject tracking) add their rows
// through the row hook, after the video rows.
for (const row of mlBenchRows(ML_STEPS)) registerBenchRow(row);
import { projectDirOf } from '../context.js';
import { example } from '../help.js';
import { CliError, parsePositive, printJson } from '../output.js';
import { scaffoldMotion } from './motion.js';

/**
 * Formats a size in bytes as MB with one decimal.
 */
function megabytes(bytes: number | undefined): string {
  return bytes === undefined ? '' : `${(bytes / 1e6).toFixed(1)} MB`;
}

/**
 * One table line of a bench row: the step, the GPU and CPU wall clock, the speed-up, the sizes,
 * the SSIM and the GPU device; a skipped or failed row says why.
 */
function rowLine(row: BenchResult): string[] {
  if (row.skipped !== undefined)
    return [row.label, '-', '-', '-', '', '', '', `skipped: ${row.skipped}`];
  if (row.error !== undefined)
    return [row.label, '-', '-', '-', '', '', '', `failed: ${row.error}`];
  const seconds = (value: number | undefined) =>
    value === undefined ? '-' : `${value.toFixed(2)} s`;
  const speedup =
    row.gpu != null && row.cpu != null && row.gpu.seconds > 0
      ? `${(row.cpu.seconds / row.gpu.seconds).toFixed(2)}x`
      : '-';
  const ssim = row.gpu?.ssim ?? row.cpu?.ssim;
  return [
    row.label,
    seconds(row.gpu?.seconds),
    seconds(row.cpu?.seconds),
    speedup,
    megabytes(row.gpu?.bytes),
    megabytes(row.cpu?.bytes),
    ssim === undefined ? '' : ssim.toFixed(4),
    row.gpu?.device ?? row.note ?? '',
  ];
}

/**
 * The bench table for a person: one line per row, then the job pool and the analysis decode.
 */
export function benchTable(profile: MachineProfile): string {
  const head = ['Step', 'GPU', 'CPU', 'Speed-up', 'GPU size', 'CPU size', 'SSIM', 'GPU device'];
  const lines = [head, ...profile.rows.map(rowLine)];
  const widths = head.map((_, at) => Math.max(...lines.map((line) => (line[at] ?? '').length)));
  const table = lines.map((line) =>
    line
      .map((cell, at) => cell.padEnd(at === line.length - 1 ? 0 : (widths[at] ?? 0)))
      .join('  ')
      .trimEnd(),
  );
  const pool =
    profile.pool === null
      ? 'Job pool: not measured'
      : `Job pool: ${profile.pool.jobs} at once (${profile.pool.runs.map((run) => `${run.jobs} jobs ${run.seconds.toFixed(2)} s`).join(', ')})`;
  return [
    `${profile.cpu}, ${profile.ffmpeg}; samples of ${profile.sample_s} s; ${profile.measured_at}`,
    ...table,
    pool,
    `Analysis passes decode with: ${profile.analysis_decode}`,
    'SSIM: an encode row against the source; a tool row, the GPU output against the CPU output.',
  ].join('\n');
}

/**
 * Registers `mycs bench`: measures the heavy steps on this machine, GPU path against forced CPU
 * path, and writes the machine profile to the studio home.
 */
export function register(program: Command): void {
  const command = program
    .command('bench')
    .description(
      'Measure each heavy step on generated samples, GPU path against the forced CPU path: wall clock, file size and SSIM (the video steps, then the model steps, which download their models on first use); measure how many encodes run side by side; write the machine profile to the studio home (mycs batch and the analysis passes use it)',
    )
    .option('--json', 'print the profile as one JSON line')
    .option('--seconds <n>', 'the length of the samples in seconds', parsePositive, 10)
    .option('--rows <ids>', 'only these rows, comma-separated (such as cut,deliver)')
    .option('--no-pool', 'skip the job pool measurement')
    .action(
      async (
        options: { json?: boolean; seconds: number; rows?: string; pool: boolean },
        self: Command,
      ) => {
        const home = studioHome();
        const { settings } = loadSettings({ projectDir: projectDirOf(self), home });
        const rows = [...VIDEO_ROWS, ...registeredBenchRows()];
        const only =
          options.rows === undefined ? [] : options.rows.split(',').map((id) => id.trim());
        const unknown = only.filter((id) => !rows.some((row) => row.id === id));
        if (unknown.length > 0) {
          throw new CliError(
            `no bench row ${unknown.join(', ')}`,
            `use --rows with ${rows.map((row) => row.id).join(', ')}`,
          );
        }
        const version = runCommand('ffmpeg', ['-hide_banner', '-version']);
        if (version.code !== 0) {
          throw new CliError(
            'ffmpeg is not installed or not on PATH',
            'run mycs doctor: it shows how to install ffmpeg',
          );
        }
        const profile = await runBench({
          home,
          settings,
          seconds: options.seconds,
          rows,
          only,
          pool: options.pool,
          ffmpeg: version.stdout.split('\n')[0]?.trim() ?? '',
          scaffoldMotion,
          onRow: (row) => {
            if (options.json !== true) process.stderr.write(`bench: ${row.label} done\n`);
          },
        });
        const file = writeProfile(home, profile);
        if (options.json === true) printJson({ profile_file: file, ...profile });
        else process.stdout.write(`${benchTable(profile)}\nProfile: ${profileFile(home)}\n`);
      },
    );
  example(command, 'mycs bench', 'mycs bench --rows cut,deliver --no-pool --json');
}
