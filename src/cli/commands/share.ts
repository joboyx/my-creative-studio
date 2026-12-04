import { join } from 'node:path';
import { type Command, Option } from 'commander';
import { STUDIO_DIR } from '../../core/project-folder.js';
import { loadSettings } from '../../core/settings/load.js';
import { studioHome } from '../../core/settings/home.js';
import { shareDoctor } from '../../core/share/doctor.js';
import { type FollowPush, followRun } from '../../core/share/follow.js';
import {
  type PushOutcome,
  type PushRefusal,
  pushShare,
  termRefusal,
} from '../../core/share/push.js';
import { type ShareTarget, shareTarget } from '../../core/share/settings.js';
import { readShares, updateShares } from '../../core/share/shares.js';
import { DirSink } from '../../core/share/sink.js';
import { SnapshotRefused, publishSnapshot } from '../../core/share/snapshot.js';
import { type TargetContext, publisherFor } from '../../core/share/targets.js';
import { writeEvent } from '../../core/writer.js';
import {
  TUNNELS,
  TUNNEL_FIX,
  type TunnelKind,
  firstTunnel,
  startTunnel,
  tunnelVersion,
} from '../../server/tunnel.js';
import { type RunContext, projectDirOf, runContext } from '../context.js';
import { example } from '../help.js';
import { CliError, Refusal, printJson, printJsonError } from '../output.js';
import { SOURCES_FLAG, SOURCES_HELP, homeSettingsFile, snapshotMaker } from './snapshot.js';

function targetOption(): Option {
  return new Option(
    '--target <target>',
    'the share target (default: share.target of the home settings)',
  ).choices(shareTarget.options);
}

function internalsOption(): Option {
  return new Option(
    '--include-internals',
    'keep prompts, costs, local file paths and motion preview bundles (left out by default)',
  );
}

/*
 * The target context. `keys_command` comes from the loaded settings, where the loader keeps it
 * only from the home settings file.
 */
function targetContext(context: {
  projectDir: string;
  home: string;
  settings: { keys_command?: string | undefined };
}): TargetContext {
  return {
    projectDir: context.projectDir,
    home: context.home,
    settingsFile: homeSettingsFile(context),
    env: process.env,
    keysCommand: context.settings.keys_command,
  };
}

/*
 * A signal that aborts on Ctrl-C or SIGTERM, for the commands that keep running.
 */
function stopSignal(): AbortSignal {
  const controller = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => controller.abort());
  }
  return controller.signal;
}

/*
 * A follower reports a refused or failed push as one `warn` line in the run's feed, once per
 * distinct problem, so the user sees why the shared copy stopped updating.
 */
function warner(context: RunContext): (message: string | null) => void {
  let last: string | null = null;
  return (message) => {
    if (message === null || message === last) {
      last = message;
      return;
    }
    last = message;
    writeEvent(context, {
      run: context.run,
      by: 'studio',
      type: 'warn',
      data: { source: 'share', message },
    });
  };
}

function pushLine(outcome: Exclude<PushOutcome, { kind: 'refused' }>, follow: boolean): object {
  const { share } = outcome;
  return {
    run: share.run,
    target: share.target,
    share: share.id,
    url: share.url,
    location: share.location,
    expires_at: share.expires_at,
    pushed: outcome.kind === 'pushed' ? outcome.written : 0,
    unchanged: outcome.kind === 'unchanged',
    follow,
  };
}

function registerPush(share: Command): void {
  const command = share
    .command('push')
    .description(
      'Push a read-only snapshot of the run to its share link; prints {"url","share","expires_at"}. With --follow it keeps the link up to date until the run ends',
    )
    .addOption(targetOption())
    .option(
      '--follow',
      'keep running: push each change, at most every 30 s and at once on gates, versions and stage ends',
    )
    .addOption(internalsOption())
    .option(SOURCES_FLAG, SOURCES_HELP)
    .action(
      async (
        options: {
          target?: ShareTarget;
          follow?: boolean;
          includeInternals?: boolean;
          includeSources?: boolean;
        },
        self: Command,
      ) => {
        const context = runContext(self);
        const settings = context.settings.share;
        const publisher = publisherFor(settings, options.target, targetContext(context));
        const push = (force: boolean) =>
          pushShare({
            projectDir: context.projectDir,
            run: context.run,
            publisher,
            settings,
            settingsFile: homeSettingsFile(context),
            snapshot: snapshotMaker(context, options),
            force,
          });
        const first = await push(true);
        if (first.kind === 'refused') throw new Refusal(first.refusal.code, first.refusal.message);
        if (first.kind === 'pushed' && first.created) {
          const data =
            first.share.url === null
              ? { target: publisher.target }
              : { target: publisher.target, url: first.share.url };
          writeEvent(context, { run: context.run, by: 'agent', type: 'share.push', data });
        }
        printJson(pushLine(first, options.follow === true));
        if (options.follow !== true) return;
        const warn = warner(context);
        const id = first.share.id;
        await followRun({
          projectDir: context.projectDir,
          run: context.run,
          lastPushAt: Date.now(),
          signal: stopSignal(),
          paused: () =>
            readShares(context.projectDir).find((entry) => entry.id === id)?.paused === true,
          push: async (): Promise<FollowPush> => {
            try {
              const outcome = await push(false);
              warn(outcome.kind === 'refused' ? outcome.refusal.message : null);
              return 'done';
            } catch (error) {
              warn(`the push to ${publisher.target} failed: ${(error as Error).message}`);
              return 'retry';
            }
          },
        });
      },
    );
  example(command, 'mycs share push', 'mycs share push --target dir --follow');
}

function registerQuick(share: Command): void {
  const command = share
    .command('quick')
    .description(
      'Serve a read-only snapshot of the run through a tunnel (the computer must stay on); prints {"url"} and follows the run until stopped',
    )
    .addOption(
      new Option(
        '--tunnel <tunnel>',
        'the tunnel (default: the first installed); none serves on this computer only',
      ).choices([...TUNNELS, 'none']),
    )
    .addOption(internalsOption())
    .option(SOURCES_FLAG, SOURCES_HELP)
    .action(
      async (
        options: {
          tunnel?: TunnelKind | 'none';
          includeInternals?: boolean;
          includeSources?: boolean;
        },
        self: Command,
      ) => {
        const context = runContext(self);
        const kind = options.tunnel ?? firstTunnel();
        if (kind === null) {
          throw new CliError(
            'no tunnel tool is installed (cloudflared or tailscale)',
            `${TUNNEL_FIX.cloudflared}; or run mycs share quick --tunnel none for a local address`,
          );
        }
        const folder = join(context.projectDir, STUDIO_DIR, 'snapshots', `quick-${context.run}`);
        const make = snapshotMaker(context, options);
        const settingsFile = homeSettingsFile(context);
        // Only a snapshot that passes the private-term and recorded-file checks reaches the
        // served folder.
        const publish = async (): Promise<PushRefusal | null> => {
          const snapshot = make();
          const refusal = termRefusal(snapshot, context.settings.share, settingsFile);
          if (refusal !== null) return refusal;
          try {
            await publishSnapshot(snapshot, new DirSink(folder, true));
          } catch (error) {
            if (!(error instanceof SnapshotRefused)) throw error;
            return { code: error.code, message: error.message };
          }
          return null;
        };
        const refused = await publish();
        if (refused !== null) throw new Refusal(refused.code, refused.message);
        // Loaded here, not at start-up: the HTTP server module reads the web globals, which
        // loads Node's fetch code (about 15 ms) on every command.
        const { serveStatic } = await import('../../server/static.js');
        const server = await serveStatic(folder);
        let tunnel: Awaited<ReturnType<typeof startTunnel>> | null = null;
        try {
          tunnel = kind === 'none' ? null : await startTunnel(kind, server.port);
        } catch (error) {
          server.stop();
          throw error;
        }
        const url = `${tunnel?.url ?? server.url}/`;
        writeEvent(context, {
          run: context.run,
          by: 'agent',
          type: 'share.push',
          data: { target: 'quick', url },
        });
        printJson({ run: context.run, url, local: `${server.url}/`, tunnel: kind });
        const signal = stopSignal();
        const ended = new Promise<void>((done) => {
          signal.addEventListener('abort', () => done(), { once: true });
          void tunnel?.exited.then(() => {
            // A tunnel that ends after the user stopped the quick share is no failure.
            if (signal.aborted) return;
            printJsonError({
              error: `the ${kind} tunnel stopped`,
              hint: 'run mycs share quick again for a new link',
            });
            process.exitCode = 1;
            done();
          });
        });
        const stopped = new AbortController();
        void ended.then(() => stopped.abort());
        const warn = warner(context);
        await followRun({
          projectDir: context.projectDir,
          run: context.run,
          lastPushAt: Date.now(),
          signal: stopped.signal,
          push: async (): Promise<FollowPush> => {
            warn((await publish())?.message ?? null);
            return 'done';
          },
        });
        // A run that ended stays served until the user stops the quick share.
        await ended;
        tunnel?.stop();
        server.stop();
      },
    );
  example(command, 'mycs share quick', 'mycs share quick --tunnel none');
}

function registerPause(share: Command, name: 'pause' | 'resume'): void {
  const paused = name === 'pause';
  const command = share
    .command(name)
    .description(
      paused
        ? 'Hold the run share links: a follower pushes nothing until resume; prints {"paused":true,"shares"}'
        : 'Let the run share links update again; prints {"paused":false,"shares"}',
    )
    .addOption(targetOption())
    .action((options: { target?: ShareTarget }, self: Command) => {
      const context = runContext(self);
      const matches = (entry: { run: string; target: string }) =>
        entry.run === context.run &&
        (options.target === undefined || entry.target === options.target);
      const ids = readShares(context.projectDir)
        .filter(matches)
        .map((entry) => entry.id);
      if (ids.length === 0) {
        throw new CliError(
          `run ${context.run} has no share link${options.target === undefined ? '' : ` to ${options.target}`}`,
          'run mycs share push first',
        );
      }
      updateShares(context.projectDir, (shares) =>
        shares.map((entry) => (matches(entry) ? { ...entry, paused } : entry)),
      );
      printJson({ run: context.run, paused, shares: ids });
    });
  example(command, `mycs share ${name}`, `mycs share ${name} --target s3`);
}

function registerPrune(share: Command): void {
  const command = share
    .command('prune')
    .description(
      'Remove the expired share links of the project from their targets; prints {"pruned","kept"}',
    )
    .action(async (_options: object, self: Command) => {
      const projectDir = projectDirOf(self);
      const home = studioHome();
      const { settings } = loadSettings({ projectDir, home });
      const context = targetContext({ projectDir, home, settings });
      const now = Date.now();
      const pruned: object[] = [];
      const kept: object[] = [];
      for (const entry of readShares(projectDir)) {
        if (Date.parse(entry.expires_at) > now) continue;
        const facts = { share: entry.id, run: entry.run, target: entry.target };
        let reason: string | null;
        try {
          reason = await publisherFor(settings.share, entry.target, context).remove(
            entry.id,
            entry.files,
          );
        } catch (error) {
          reason = (error as Error).message;
        }
        if (reason === null) {
          updateShares(projectDir, (shares) => shares.filter((item) => item.id !== entry.id));
          pruned.push(facts);
        } else {
          kept.push({ ...facts, reason });
        }
      }
      printJson({ pruned, kept });
    });
  example(command, 'mycs share prune');
}

function registerDoctor(share: Command): void {
  const command = share
    .command('doctor')
    .description(
      'Check sharing: upload a test file to the target, fetch it from its public address, delete it; list the tunnels; prints {"ok","checks"}',
    )
    .addOption(targetOption())
    .action(async (options: { target?: ShareTarget }, self: Command) => {
      const projectDir = projectDirOf(self);
      const home = studioHome();
      const { settings } = loadSettings({ projectDir, home });
      const result = await shareDoctor({
        settings: settings.share,
        target: options.target,
        context: targetContext({ projectDir, home, settings }),
        tunnels: TUNNELS.map((id) => ({ id, version: tunnelVersion(id), fix: TUNNEL_FIX[id] })),
      });
      printJson(result);
      if (!result.ok) {
        const failed = result.checks.find((check) => !check.ok);
        printJsonError({
          error: `share doctor: ${failed?.found ?? 'a check failed'}`,
          hint: failed?.fix ?? 'see the checks',
        });
        process.exitCode = 1;
      }
    });
  example(command, 'mycs share doctor', 'mycs share doctor --target s3');
}

/**
 * Registers `mycs share push|quick|pause|resume|prune|doctor`: read-only snapshots of a run on a
 * share link, a quick share through a tunnel, and the upkeep of the links.
 */
export function register(program: Command): void {
  const share = program
    .command('share')
    .description(
      'Share a read-only snapshot of the run: push, quick, pause, resume, prune, doctor',
    );
  registerPush(share);
  registerQuick(share);
  registerPause(share, 'pause');
  registerPause(share, 'resume');
  registerPrune(share);
  registerDoctor(share);
}
