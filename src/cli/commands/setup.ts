import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import type { Command } from 'commander';
import { doctorLines, runDoctor } from '../../core/doctor/checks.js';
import { systemProbe } from '../../core/doctor/probe.js';
import { SETTINGS_FILE } from '../../core/settings/load.js';
import { studioHome } from '../../core/settings/home.js';
import { usdText } from '../../core/money.js';
import {
  copySettingsSchema,
  findSettingsSchema,
  starterSettings,
  writeStarterSettings,
} from '../../core/starter-settings.js';
import { projectDirOf } from '../context.js';
import { printJson } from '../output.js';
import { type MachineDeps, reportMissing } from './doctor.js';

const SETUP_FIX = 'mycs setup';

/**
 * Adds `mycs setup [--yes] [--json]`: runs the doctor checks, prints the install commands for
 * what is missing (it installs nothing), and writes a starter home `settings.json` when there is
 * none, next to a fresh copy of the settings schema. `--json` prints one object for agents
 * instead of the text and writes the settings only with `--yes`. An existing settings file is
 * never changed. Exits 1 when a required check is still missing.
 */
export function registerSetup(program: Command, deps: MachineDeps = {}): void {
  program
    .command('setup')
    .description('Check the tools, print install commands, and write a starter settings.json')
    .option('--yes', 'write the starter settings.json without asking')
    .option(
      '--json',
      'print one JSON object (home, settings_path, written, budget_usd, missing); writes settings only with --yes',
    )
    .action(async (options: { yes?: boolean; json?: boolean }, command: Command) => {
      const probe = deps.probe ?? systemProbe();
      const home = studioHome({ platform: probe.platform, env: probe.env, homedir: probe.homedir });
      const file = join(home, SETTINGS_FILE);

      // The schema copy is refreshed on every run, so the home settings link the installed one.
      copySettingsSchema(home, findSettingsSchema(import.meta.url));
      // The settings step runs first, so the checks below see the file it wrote. With --json
      // only --yes writes: a question would break the JSON on stdout.
      const exists = existsSync(file);
      const write =
        !exists &&
        (options.yes === true ||
          (options.json !== true && (!process.stdin.isTTY || (await confirm(file)))));
      if (write) writeStarterSettings(home);
      // The budget every run gets when the user names none; the user should know it.
      const budget = write ? (starterSettings().budget_usd ?? null) : null;

      const checks = runDoctor({ probe, projectDir: projectDirOf(command) });
      process.exitCode = reportMissing(checks);
      if (options.json) {
        const missing = checks
          .filter((check) => check.status !== 'ok')
          .map(({ id, status, found, fix }) => ({ id, status, found, fix }));
        printJson({ home, settings_path: file, written: write, budget_usd: budget, missing });
        return;
      }

      const settingsLine = exists
        ? `Settings: ${file} exists; setup leaves it as it is.`
        : budget !== null
          ? `Settings: wrote a starter ${file} with a ${usdText(budget)} budget per run (budget_usd; change it there)`
          : `Settings: not written. Run mycs setup --yes to write ${file}`;
      const out: string[] = [...doctorLines(checks), ''];
      const fixes = [
        ...new Set(
          checks.flatMap((check) =>
            check.status !== 'ok' && check.fix !== null && check.fix !== SETUP_FIX
              ? [check.fix]
              : [],
          ),
        ),
      ];
      if (fixes.length > 0) {
        out.push('To add what is missing, run:', ...fixes.map((fix) => `  ${fix}`), '');
      }
      out.push(
        settingsLine,
        `Studio home: ${home}`,
        'Next: in your project folder, start a run with mycs run start (see mycs run start --help).',
        'Run mycs doctor again after you install anything.',
      );
      process.stdout.write(`${out.join('\n')}\n`);
    });
}

async function confirm(file: string): Promise<boolean> {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await prompt.question(`Write a starter ${file}? [Y/n] `);
    return answer.trim() === '' || /^y/i.test(answer.trim());
  } finally {
    prompt.close();
  }
}
