import type { Command } from 'commander';
import {
  type DoctorCheck,
  doctorExitCode,
  doctorLines,
  runDoctor,
} from '../../core/doctor/checks.js';
import { shippedCraftDir } from '../../core/craft.js';
import { craftDoctorCheck } from '../../core/doctor/craft.js';
import { type SystemProbe, systemProbe } from '../../core/doctor/probe.js';
import { studioHome } from '../../core/settings/home.js';
import { motionDoctorCheck } from '../../tools/motion/cache.js';
import { projectDirOf } from '../context.js';
import { printJson, printJsonError } from '../output.js';

/**
 * What the doctor and setup commands read from the machine. Tests pass a fake probe.
 */
export interface MachineDeps {
  /**
   * The machine facts; defaults to the running machine.
   */
  probe?: SystemProbe;
  /**
   * The clock the craft check measures note ages with; defaults to now.
   */
  now?: () => Date;
}

/**
 * Adds `mycs doctor [--json]`: checks the tools, the studio home, the settings, hooks and
 * provider keys (set or unset, never a value). The project settings come from the global
 * `--project` folder; the studio home comes from the probe's environment. Exits 1 when a required
 * check is missing. It only reads, so it starts no hooks.
 */
export function registerDoctor(program: Command, deps: MachineDeps = {}): void {
  program
    .command('doctor')
    .description('Check the tools, settings and keys this machine has for the studio')
    .option('--json', 'print the checks as JSON for agents and scripts')
    .action((options: { json?: boolean }, command: Command) => {
      const probe = deps.probe ?? systemProbe();
      const projectDir = projectDirOf(command);
      const home = studioHome({ platform: probe.platform, env: probe.env, homedir: probe.homedir });
      const checks = [
        ...runDoctor({ probe, projectDir }),
        motionDoctorCheck(probe.env),
        craftDoctorCheck(
          { shipped: shippedCraftDir(), home, projectDir },
          deps.now?.() ?? new Date(),
        ),
      ];
      if (options.json) printJson(checks);
      else process.stdout.write(`${doctorLines(checks).join('\n')}\n`);
      process.exitCode = reportMissing(checks);
    });
}

/**
 * Returns the exit code of the doctor checks. When a required check is missing (exit 1) it also
 * prints `{"error": "missing: …", "hint"}` on stderr, so the failure reads like any CLI error.
 */
export function reportMissing(checks: readonly DoctorCheck[]): number {
  const code = doctorExitCode(checks);
  if (code !== 0) {
    const missing = checks.filter((check) => check.status === 'missing').map((check) => check.id);
    printJsonError({
      error: `missing: ${missing.join(', ')}`,
      hint: 'run mycs setup for install commands',
    });
  }
  return code;
}
