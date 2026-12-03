import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { killTree } from '../core/process-tree.js';

/**
 * The tunnels a quick share can use: a Cloudflare quick tunnel (no account) or Tailscale Funnel.
 */
export const TUNNELS = ['cloudflared', 'tailscale'] as const;

/**
 * A tunnel kind.
 */
export type TunnelKind = (typeof TUNNELS)[number];

/**
 * How long a tunnel may take to print its public address, in milliseconds.
 */
export const TUNNEL_START_MS = 45_000;

// How long a stopped tunnel may take to end before its process tree is killed.
const TUNNEL_STOP_GRACE_MS = 5_000;

/**
 * The install or set-up step of each tunnel.
 */
export const TUNNEL_FIX: Record<TunnelKind, string> = {
  cloudflared:
    'install cloudflared (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/); a quick tunnel needs no account',
  tailscale:
    'install Tailscale, sign in, and allow Funnel for this device in the tailnet policy (https://tailscale.com/kb/1223/funnel)',
};

/**
 * Returns the version line of a tunnel tool, or null when it is not installed.
 */
export function tunnelVersion(kind: TunnelKind): string | null {
  const result = spawnSync(kind, kind === 'cloudflared' ? ['--version'] : ['version'], {
    encoding: 'utf8',
    timeout: 5000,
  });
  if (result.error !== undefined || result.status !== 0) return null;
  return (result.stdout || result.stderr).split('\n')[0]?.trim() ?? kind;
}

/**
 * The first installed tunnel, in the order of `TUNNELS`, or null.
 */
export function firstTunnel(): TunnelKind | null {
  return TUNNELS.find((kind) => tunnelVersion(kind) !== null) ?? null;
}

/**
 * A tunnel that did not start: the message says why, the hint what to do.
 */
export class TunnelError extends Error {
  /**
   * What to do next.
   */
  readonly hint: string;

  /**
   * Makes the error.
   */
  constructor(message: string, hint: string) {
    super(message);
    this.name = 'TunnelError';
    this.hint = hint;
  }
}

const ADDRESS: Record<TunnelKind, RegExp> = {
  cloudflared: /https:\/\/[a-z0-9-]+\.trycloudflare\.com/,
  tailscale: /https:\/\/[a-z0-9.-]+\.ts\.net\S*/,
};

/**
 * Starts a tunnel from the internet to a local port and resolves with its public address when
 * the tool prints it. `stop` ends the tunnel (Funnel in the foreground removes its config when it
 * ends). `exited` resolves when the tunnel process ends, for whatever reason.
 */
export function startTunnel(
  kind: TunnelKind,
  port: number,
): Promise<{ url: string; stop(): void; exited: Promise<void> }> {
  const args =
    kind === 'cloudflared'
      ? ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`]
      : ['funnel', String(port)];
  /*
   * The tunnel leads its own process group: a launcher such as the macOS `tailscale` shell
   * script starts the real binary as its child, and a signal to the launcher alone leaves that
   * binary running (and the tunnel open).
   */
  const child: ChildProcess = spawn(kind, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  let closed = false;
  const exited = new Promise<void>((done) =>
    child.once('close', () => {
      closed = true;
      done();
    }),
  );
  // SIGTERM first, so Funnel removes its config; the whole tree goes after a grace period.
  const stop = () => {
    if (closed || child.pid === undefined) return;
    const force = setTimeout(() => killTree(child), TUNNEL_STOP_GRACE_MS);
    void exited.then(() => clearTimeout(force));
    if (process.platform === 'win32') {
      child.kill('SIGTERM');
      return;
    }
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch (error) {
      // ESRCH: the group ended between its last event and this call; there is nothing to stop.
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  };
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => {
      stop();
      reject(
        new TunnelError(
          `${kind} printed no public address in ${TUNNEL_START_MS / 1000} s`,
          `${TUNNEL_FIX[kind]}; or run mycs share quick --tunnel none for a local address`,
        ),
      );
    }, TUNNEL_START_MS);
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      const match = ADDRESS[kind].exec(output);
      if (match === null) return;
      clearTimeout(timer);
      resolve({ url: match[0].replace(/\/$/, ''), stop, exited });
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new TunnelError(`${kind} could not start: ${error.message}`, TUNNEL_FIX[kind]));
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(
        new TunnelError(
          `${kind} exited with code ${code} before it printed a public address`,
          TUNNEL_FIX[kind],
        ),
      );
    });
  });
}
