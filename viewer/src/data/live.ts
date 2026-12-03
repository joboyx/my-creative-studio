import { useSyncExternalStore } from 'react';
import type { AssetRecord, StudioEvent } from '../../../src/core/pure.js';
import { ApiError, type Bootstrap, fetchBootstrap, parseAsset, parseEvent } from './api.js';

/**
 * Where the connection to the studio server is: loading the project, the project failed to load,
 * live on the event stream, or the stream dropped and the browser is trying again.
 */
export type Connection =
  | { kind: 'loading' }
  | { kind: 'failed'; message: string; hint?: string }
  | { kind: 'live' }
  | { kind: 'gone' };

/**
 * What the page knows about the project at one moment. A new object after every change.
 */
export interface LiveSnapshot {
  /**
   * The connection state.
   */
  connection: Connection;
  /**
   * The bootstrap data with every event and asset received since, or null before it loaded.
   */
  data: Bootstrap | null;
}

/**
 * Where the page gets the project from: the live studio server (`LiveStore`) or a snapshot's
 * `run.json` (`SnapshotStore`).
 */
export interface DataStore {
  /**
   * Adds a change listener and returns the function that removes it.
   */
  subscribe(listener: () => void): () => void;
  /**
   * Returns the current snapshot.
   */
  getSnapshot(): LiveSnapshot;
  /**
   * Loads the project and starts to follow it; call again to retry after a failed load.
   */
  start(): Promise<void>;
}

/*
 * Stream messages come in bursts (the stream can replay the log when it connects), so they are
 * applied in one batch per frame instead of one render per message.
 */
const BATCH_MS = 50;

/**
 * Loads the project and follows the event stream. Events and assets are kept once each, by id:
 * every connect sends all asset records again.
 */
export class LiveStore implements DataStore {
  private snapshot: LiveSnapshot = { connection: { kind: 'loading' }, data: null };
  private readonly listeners = new Set<() => void>();
  private source: EventSource | null = null;
  private seenEvents = new Set<string>();
  private seenAssets = new Set<string>();
  private pendingEvents: StudioEvent[] = [];
  private pendingAssets: AssetRecord[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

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
   * Loads the project, then opens the event stream. Call again to retry after a failed load.
   */
  async start(): Promise<void> {
    this.stop();
    this.set({ connection: { kind: 'loading' }, data: null });
    let data: Bootstrap;
    try {
      data = await fetchBootstrap();
    } catch (error) {
      // The page shows a failed load with a retry; there is nothing else to recover here.
      const hint =
        error instanceof ApiError ? error.hint : 'Check that `mycs serve` runs, then retry.';
      const message = error instanceof Error ? error.message : 'The project could not be loaded.';
      this.set({
        connection:
          hint === undefined ? { kind: 'failed', message } : { kind: 'failed', message, hint },
        data: null,
      });
      return;
    }
    this.seenEvents = new Set(data.events.map((event) => event.id));
    this.seenAssets = new Set(data.assets.map((asset) => asset.id));
    this.set({ connection: { kind: 'live' }, data });
    this.open(data.events.length);
  }

  /**
   * Closes the event stream.
   */
  stop(): void {
    this.source?.close();
    this.source = null;
    if (this.flushTimer !== null) clearTimeout(this.flushTimer);
    this.flushTimer = null;
  }

  /*
   * Opens the stream after the `known` events of the bootstrap. An event message id is its line
   * in the log, so the first connect asks for the lines after the last known one; the browser
   * sends Last-Event-ID on its own reconnects. Asset records come again on every connect.
   */
  private open(known: number): void {
    const source = new EventSource(
      known === 0 ? '/api/stream' : `/api/stream?lastEventId=${known - 1}`,
    );
    this.source = source;
    source.addEventListener('open', () => this.setConnection({ kind: 'live' }));
    // The browser retries on its own and sends Last-Event-ID; the page shows that it is gone.
    source.addEventListener('error', () => this.setConnection({ kind: 'gone' }));
    source.addEventListener('event', (message) => {
      const event = parseEvent(JSON.parse((message as MessageEvent<string>).data));
      if (this.seenEvents.has(event.id)) return;
      this.seenEvents.add(event.id);
      this.pendingEvents.push(event);
      this.schedule();
    });
    source.addEventListener('asset', (message) => {
      const asset = parseAsset(JSON.parse((message as MessageEvent<string>).data));
      if (this.seenAssets.has(asset.id)) return;
      this.seenAssets.add(asset.id);
      this.pendingAssets.push(asset);
      this.schedule();
    });
  }

  private schedule(): void {
    this.flushTimer ??= setTimeout(() => this.flush(), BATCH_MS);
  }

  private flush(): void {
    this.flushTimer = null;
    const data = this.snapshot.data;
    if (data === null) return;
    const events = this.pendingEvents;
    const assets = this.pendingAssets;
    this.pendingEvents = [];
    this.pendingAssets = [];
    this.set({
      connection: this.snapshot.connection,
      data: {
        ...data,
        events: events.length === 0 ? data.events : [...data.events, ...events],
        assets: assets.length === 0 ? data.assets : [...data.assets, ...assets],
      },
    });
  }

  private setConnection(connection: Connection): void {
    if (this.snapshot.connection.kind === connection.kind) return;
    this.set({ ...this.snapshot, connection });
  }

  private set(snapshot: LiveSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
}

/**
 * Returns the current snapshot of a live store and re-renders on each change.
 */
export function useLive(store: DataStore): LiveSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
