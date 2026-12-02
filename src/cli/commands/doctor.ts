import type { Command } from 'commander';
import { doctorExitCode, doctorLines, runDoctor } from '../../core/doctor/checks.js';
import { type SystemProbe, systemProbe } from '../../core/doctor/probe.js';
import { projectDirOf } from '../context.js';

/**
 * What the doctor and setup commands read from the machine. Tests pass a fake probe.
 */
export interface MachineDeps {
  /**
   * The machine facts; defaults to the running machine.
   */
  probe?: SystemProbe;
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
      const checks = runDoctor({
        probe: deps.probe ?? systemProbe(),
        projectDir: projectDirOf(command),
      });
      const text = options.json ? JSON.stringify(checks, null, 2) : doctorLines(checks).join('\n');
      process.stdout.write(`${text}\n`);
      process.exitCode = doctorExitCode(checks);
    });
}
