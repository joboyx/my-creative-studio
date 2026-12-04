import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import { findInstalledFile } from '../../core/installed-file.js';
import { STUDIO_DIR } from '../../core/project-folder.js';
import { SETTINGS_FILE } from '../../core/settings/load.js';
import { termRefusal } from '../../core/share/push.js';
import { MOTION_PREVIEW_TOOL } from '../../core/share/run-json.js';
import { DirSink } from '../../core/share/sink.js';
import {
  type PreparedSnapshot,
  SnapshotRefused,
  prepareSnapshot,
  publishSnapshot,
} from '../../core/share/snapshot.js';
import { writeZip } from '../../core/share/zip.js';
import { workflowLayouts } from '../../core/workflows.js';
import { type RunContext, runContext } from '../context.js';
import { example } from '../help.js';
import { Refusal, printJson } from '../output.js';

/**
 * The package.json version. scripts/build.mjs replaces it with a string literal at build time.
 */
declare const __MYCS_VERSION__: string;

/**
 * The flag that ships the sources' files in a snapshot.
 */
export const SOURCES_FLAG = '--include-sources';

/**
 * The help text of `--include-sources`.
 */
export const SOURCES_HELP =
  'also ship the files of the sources you brought in (left out by default: a source can be large)';

/**
 * Returns a function that makes the snapshot of the context's run as it is now. The page build
 * sits beside the CLI bundle (dist/mycs.mjs and dist/viewer/); the workflow layouts come from the
 * shipped workflows and the home drop-ins, as `mycs serve` sends them.
 */
export function snapshotMaker(
  context: RunContext,
  options: { includeInternals?: boolean; includeSources?: boolean },
): () => PreparedSnapshot {
  const viewerDir = resolve(fileURLToPath(new URL('viewer/', import.meta.url)));
  const shippedDir = dirname(findInstalledFile(import.meta.url, 'workflows'));
  return () =>
    prepareSnapshot({
      projectDir: context.projectDir,
      home: context.home,
      viewerDir,
      run: context.run,
      internals: options.includeInternals === true,
      includeSources: options.includeSources === true,
      workflows: workflowLayouts({ shippedDir, home: context.home }),
      version: __MYCS_VERSION__,
    });
}

/**
 * The home settings file, named in hints and refusals.
 */
export function homeSettingsFile(context: { home: string }): string {
  return join(context.home, SETTINGS_FILE);
}

/**
 * Registers `mycs snapshot`: a static, read-only copy of the run's page (Dailies), as a folder or
 * one zip file.
 */
export function register(program: Command): void {
  const command = program
    .command('snapshot')
    .description(
      'Write a read-only copy of the run page (Dailies): the page, run.json and the media; prints {"run","dir","files"}',
    )
    .option(
      '--out <dir>',
      'the folder to write (default: .my-creative-studio/snapshots/<run> in the project)',
    )
    .option('--zip', 'also write the folder as one zip file, <dir>.zip')
    .option(
      '--include-internals',
      'keep prompts, costs, local file paths and motion preview bundles (left out by default)',
    )
    .option(SOURCES_FLAG, SOURCES_HELP)
    .action(
      async (
        options: {
          out?: string;
          zip?: boolean;
          includeInternals?: boolean;
          includeSources?: boolean;
        },
        self: Command,
      ) => {
        const context = runContext(self);
        const internals = options.includeInternals === true;
        const snapshot = snapshotMaker(context, options)();
        // The check runs before anything is written, so a refusal keeps the last good copy.
        const refusal = termRefusal(snapshot, context.settings.share, homeSettingsFile(context));
        if (refusal !== null) throw new Refusal(refusal.code, refusal.message);
        const dir = resolve(
          context.projectDir,
          options.out ?? join(STUDIO_DIR, 'snapshots', context.run),
        );
        const { paths } = await publishSnapshot(snapshot, new DirSink(dir, true)).catch(
          (error: unknown) => {
            if (error instanceof SnapshotRefused) throw new Refusal(error.code, error.message);
            throw error;
          },
        );
        const leftOut = snapshot.json.snapshot.left_out;
        const previews = snapshot.json.assets.filter(
          (asset) => leftOut.includes(asset.id) && asset.made.tool === MOTION_PREVIEW_TOOL,
        ).length;
        const zip = options.zip === true ? `${dir}.zip` : undefined;
        const bytes = zip === undefined ? undefined : writeZip(dir, paths, zip);
        printJson({
          run: context.run,
          dir,
          ...(zip === undefined ? {} : { zip, bytes }),
          files: paths.length,
          media: snapshot.media.length,
          sources_left_out: leftOut.length - previews,
          previews_left_out: previews,
          missing: snapshot.missing,
          internals,
        });
      },
    );
  example(command, 'mycs snapshot', 'mycs snapshot --zip --out dailies/day-1');
}
