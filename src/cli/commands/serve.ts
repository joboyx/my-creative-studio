import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Command, InvalidArgumentError } from 'commander';
import { projectContext } from '../context.js';
import { example } from '../help.js';
import { CliError, printJson } from '../output.js';

/**
 * The package.json version. scripts/build.mjs replaces it with a string literal at build time.
 */
declare const __MYCS_VERSION__: string;

interface ServeOptions {
  host: string;
  port: number;
  status?: boolean;
}

function parsePort(value: string): number {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port > 65535) {
    throw new InvalidArgumentError('must be a port from 0 to 65535 (0 picks a free port).');
  }
  return port;
}

/**
 * Registers `mycs serve`: the studio page of the project, on a local web address.
 */
export function register(program: Command): void {
  const command = program
    .command('serve')
    .description(
      'Serve the studio page of the project; prints {"url"}, or the URL of the server already running',
    )
    .option(
      '--host <address>',
      'the address to listen on; who can reach another address (a private network) is up to you',
      '127.0.0.1',
    )
    .option('--port <port>', 'the port; 0 picks a free one', parsePort, 0)
    .option(
      '--status',
      'only report: prints {"url"} of the server that runs for the project, else exits 1; never starts one',
    )
    .action(async (options: ServeOptions, self: Command) => {
      // Loaded here, not at start-up: the server module reads the web globals, which loads
      // Node's fetch code (about 15 ms) on every command.
      const { runningServer, startServer } = await import('../../server/start.js');
      const context = projectContext(self);
      const running = await runningServer(context.projectDir);
      if (options.status === true) {
        if (running === undefined) {
          throw new CliError(
            'no studio server runs for this project',
            'If you just started `mycs serve` in the background, wait a second and run `mycs serve --status` again; if it stopped, read its log and start it again in the background.',
          );
        }
        printJson({ url: running });
        return;
      }
      if (running !== undefined) {
        printJson({ url: running, reused: true });
        return;
      }
      const { url, stop } = await startServer({
        ...context,
        host: options.host,
        port: options.port,
        // The page build sits beside the CLI bundle: dist/mycs.mjs and dist/viewer/.
        viewerDir: resolve(fileURLToPath(new URL('viewer/', import.meta.url))),
        version: __MYCS_VERSION__,
      });
      for (const signal of ['SIGINT', 'SIGTERM'] as const) {
        process.once(signal, () => {
          stop();
          process.exit(0);
        });
      }
      printJson({ url });
    });
  example(
    command,
    'mycs serve',
    'mycs serve --status',
    'mycs serve --host 100.64.0.10 --port 4321',
  );
}
