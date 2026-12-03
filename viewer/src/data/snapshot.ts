import { type Bootstrap, parseBootstrap } from './api.js';
import { setLeftOut } from './mode.js';
import type { DataStore, LiveSnapshot } from './live.js';

/**
 * How often an open snapshot checks `run.json` for a newer copy, in milliseconds. It also checks
 * when the tab gets focus.
 */
export const SNAPSHOT_POLL_MS = 15_000;

/**
 * The project of a read-only snapshot: `run.json` beside the page, read again every
 * `SNAPSHOT_POLL_MS` and when the tab gets focus, so a shared run follows the live one. A failed
 * check after the first load keeps the copy on screen and marks the connection `gone`.
 */
export class SnapshotStore implements DataStore {
  private snapshot: LiveSnapshot = { connection: { kind: 'loading' }, data: null };
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private checking = false;

  /**
   * Makes a store over `url` (default `run.json` beside the page).
   */
  constructor(private readonly url = 'run.json') {}

  /**
   * Adds a change listener and returns the function that removes it.
   */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Returns the current snapshot.
   */
  getSnapshot = (): LiveSnapshot => this.snapshot;

  /**
   * Loads `run.json`, then checks it on the timer and on focus.
   */
  async start(): Promise<void> {
    this.set({ connection: { kind: 'loading' }, data: null });
    await this.check();
    if (this.timer !== null) return;
    this.timer = setInterval(() => void this.check(), SNAPSHOT_POLL_MS);
    window.addEventListener('focus', this.onFocus);
    document.addEventListener('visibilitychange', this.onFocus);
  }

  private onFocus = (): void => {
    if (document.visibilityState === 'visible') void this.check();
  };

  /*
   * Reads run.json and shows it when it differs from the copy on screen. `no-cache` asks the host
   * every time (an unchanged file is a cheap 304).
   */
  private async check(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      const response = await fetch(this.url, { cache: 'no-cache' });
      if (!response.ok) throw new Error(`run.json answered ${response.status}`);
      const data = parseBootstrap(await response.json());
      setLeftOut(data.snapshot?.left_out ?? []);
      if (!sameCopy(this.snapshot.data, data)) this.set({ connection: { kind: 'live' }, data });
      else if (this.snapshot.connection.kind !== 'live')
        this.set({ ...this.snapshot, connection: { kind: 'live' } });
    } catch (error) {
      // Nothing to recover: the page shows the last copy, or a failed load with a retry.
      if (this.snapshot.data === null) {
        this.set({
          connection: {
            kind: 'failed',
            message: error instanceof Error ? error.message : 'run.json could not be read',
            hint: 'Open the snapshot from its share link, or check that the folder holds run.json.',
          },
          data: null,
        });
      } else if (this.snapshot.connection.kind !== 'gone') {
        this.set({ ...this.snapshot, connection: { kind: 'gone' } });
      }
    } finally {
      this.checking = false;
    }
  }

  private set(snapshot: LiveSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
}

/*
 * Two copies show the same when they were made at the same time from the same events.
 */
function sameCopy(shown: Bootstrap | null, next: Bootstrap): boolean {
  return (
    shown !== null &&
    shown.snapshot?.at === next.snapshot?.at &&
    shown.events.length === next.events.length &&
    shown.assets.length === next.assets.length
  );
}
