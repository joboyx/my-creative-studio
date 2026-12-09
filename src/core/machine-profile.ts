import { availableParallelism, cpus } from 'node:os';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { DeviceFacts } from './devices.js';

/**
 * One measured row of `mycs bench`: a heavy step on the GPU path and on the forced CPU path.
 */
export const benchResult = z.object({
  id: z.string(),
  label: z.string(),
  gpu: z
    .object({
      seconds: z.number(),
      bytes: z.number().optional(),
      ssim: z.number().optional(),
      vmaf: z.number().optional(),
      device: z.string(),
    })
    .nullable(),
  cpu: z
    .object({
      seconds: z.number(),
      bytes: z.number().optional(),
      ssim: z.number().optional(),
      vmaf: z.number().optional(),
      device: z.string(),
    })
    .nullable(),
  note: z.string().optional(),
  skipped: z.string().optional(),
  error: z.string().optional(),
});

/**
 * One measured row of `mycs bench` (see `benchResult`).
 */
export type BenchResult = z.infer<typeof benchResult>;

/**
 * What `mycs bench` measured on this machine: the rows, the throughput of side-by-side encodes
 * at each job count (and the count where it stopped rising), and which decode the analysis
 * passes use (the one that measured faster).
 */
export const machineProfile = z.object({
  measured_at: z.string(),
  ffmpeg: z.string(),
  platform: z.string(),
  arch: z.string(),
  cpu: z.string(),
  sample_s: z.number(),
  rows: z.array(benchResult),
  pool: z
    .object({
      jobs: z.number().int().positive(),
      runs: z.array(z.object({ jobs: z.number().int().positive(), seconds: z.number() })),
    })
    .nullable(),
  analysis_decode: z.enum(['videotoolbox', 'software']),
});

/**
 * What `mycs bench` measured on this machine (see `machineProfile`).
 */
export type MachineProfile = z.infer<typeof machineProfile>;

/**
 * The machine profile file in the studio home.
 */
export function profileFile(home: string): string {
  return join(home, 'machine-profile.json');
}

/**
 * The machine profile of the studio home, or undefined when `mycs bench` has not written one (or
 * it does not parse: a profile from an older version is measured again).
 */
export function readProfile(home: string): MachineProfile | undefined {
  const file = profileFile(home);
  if (!existsSync(file)) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
  const parsed = machineProfile.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Writes the machine profile to the studio home.
 */
export function writeProfile(home: string, profile: MachineProfile): string {
  const file = profileFile(home);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(profile, null, 2)}\n`);
  return file;
}

/**
 * The job count where throughput stops rising: the smallest count whose wall clock for its batch
 * is no more than `count / best_rate` plus 10 %, read as "adding a job still paid". Each run
 * holds `jobs` equal jobs and the wall clock of the whole batch. One job when there are no runs.
 */
export function throughputKnee(runs: readonly { jobs: number; seconds: number }[]): number {
  let best = 1;
  let bestRate = 0;
  for (const run of [...runs].sort((a, b) => a.jobs - b.jobs)) {
    const rate = run.jobs / run.seconds;
    // A job count counts only when it gives at least 10 % more jobs per second than the best so far.
    if (rate > bestRate * 1.1) {
      best = run.jobs;
      bestRate = rate;
    }
  }
  return best;
}

/**
 * How many encodes and renders run side by side: the job count `mycs bench` measured on this
 * machine, else 2 on Apple Silicon (its media engines and CPU keep two jobs busy) and a quarter of
 * the CPU cores (1 to 4) elsewhere; the setting `jobs` caps it. Returns the limit and where it
 * comes from.
 */
export function poolLimit(
  home: string,
  setting: number | undefined,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  cores: number = cpus().length,
): { jobs: number; from: string } {
  const profile = readProfile(home);
  const machine =
    profile?.pool !== undefined && profile.pool !== null
      ? { jobs: profile.pool.jobs, from: 'measured by mycs bench' }
      : platform === 'darwin' && arch === 'arm64'
        ? { jobs: 2, from: 'Apple Silicon default (run mycs bench to measure)' }
        : {
            jobs: Math.min(4, Math.max(1, Math.floor(cores / 4))),
            from: 'a quarter of the CPU cores (run mycs bench to measure)',
          };
  if (setting !== undefined && setting < machine.jobs) {
    return { jobs: setting, from: 'the setting jobs' };
  }
  return machine;
}

/**
 * How many frames a Remotion render draws side by side (its `concurrency`): half the performance
 * cores on Apple Silicon (`sysctl -n hw.perflevel0.logicalcpu`), else half of `cores`; at least 1
 * and at most 8. Remotion's own default is half of all cores up to 8, which on Apple Silicon
 * counts the efficiency cores too and leaves no CPU for the encoder or a second job. The cap of 8
 * keeps a large machine at or below that default, so the frame memory never grows past it.
 */
export function renderConcurrency(
  facts: DeviceFacts,
  cores: number = availableParallelism(),
): number {
  if (facts.platform === 'darwin' && facts.arch === 'arm64') {
    const read = facts.run('sysctl', ['-n', 'hw.perflevel0.logicalcpu']);
    const performance = Number.parseInt(read.stdout, 10);
    // An older macOS has no perflevel keys; it counts as any other machine.
    if (read.code === 0 && performance > 0) return halfUpTo8(performance);
  }
  return halfUpTo8(cores);
}

// Half of a core count, at least 1 and at most 8 (Remotion's own upper bound).
function halfUpTo8(count: number): number {
  return Math.min(8, Math.max(1, Math.floor(count / 2)));
}
