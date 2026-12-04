import { createHash } from 'node:crypto';
import { DEFAULT_EXPIRE_DAYS, type ShareSettings } from './settings.js';
import { type ShareRecord, newShareId, readShares, updateShare, updateShares } from './shares.js';
import { type PreparedSnapshot, SnapshotRefused, checkSnapshot } from './snapshot.js';
import type { Publisher } from './targets.js';
import { privateTermMessage } from './terms.js';

/**
 * The refusal code of a snapshot that holds a private term.
 */
export const PRIVATE_TERM = 'private_term';

/**
 * The refusal code of a push to a share the user paused.
 */
export const SHARE_PAUSED = 'share_paused';

/**
 * A push the studio refused, with the code and the message that names the unblock step.
 */
export interface PushRefusal {
  code: string;
  message: string;
}

/**
 * The result of one push: the share link after it, and what happened.
 */
export type PushOutcome =
  | { kind: 'pushed'; share: ShareRecord; created: boolean; written: number }
  | { kind: 'unchanged'; share: ShareRecord }
  | { kind: 'refused'; share: ShareRecord | undefined; refusal: PushRefusal };

/**
 * The hash of what a snapshot shows: run.json without its own time, and the frames. Two
 * snapshots of an unchanged run have the same hash, so a follower pushes only changes.
 */
export function contentHash(snapshot: PreparedSnapshot): string {
  const hash = createHash('sha256');
  hash.update(
    JSON.stringify({ ...snapshot.json, snapshot: { ...snapshot.json.snapshot, at: '' } }),
  );
  for (const frame of snapshot.frames) hash.update(`\n${frame.path}\n${frame.text}`);
  return hash.digest('hex');
}

/**
 * Checks a prepared snapshot for the private terms of the settings. Returns the refusal, or null
 * when the snapshot may leave the machine.
 */
export function termRefusal(
  snapshot: PreparedSnapshot,
  settings: ShareSettings | undefined,
  settingsFile: string,
): PushRefusal | null {
  const match = checkSnapshot(snapshot, settings?.private_terms ?? []);
  return match === null
    ? null
    : { code: PRIVATE_TERM, message: privateTermMessage(match, settingsFile) };
}

/**
 * What `pushShare` needs.
 */
export interface PushOptions {
  /**
   * The project folder.
   */
  projectDir: string;
  /**
   * The run to share.
   */
  run: string;
  /**
   * The target, set up.
   */
  publisher: Publisher;
  /**
   * The share settings (private terms, expiry).
   */
  settings: ShareSettings | undefined;
  /**
   * The home settings file, named in refusals.
   */
  settingsFile: string;
  /**
   * Makes the snapshot as it is now.
   */
  snapshot: () => PreparedSnapshot;
  /**
   * Push even when nothing changed since the last push.
   */
  force?: boolean;
  /**
   * The time now (tests).
   */
  now?: Date;
}

/**
 * Pushes the run to its share link at the target, and makes the link on the first push. The
 * order keeps the last good copy online: a paused share or a snapshot that holds a private term
 * is refused before anything is written, and the target gets run.json last. Media and page
 * files already at the target are not sent again.
 */
export async function pushShare(options: PushOptions): Promise<PushOutcome> {
  const now = options.now ?? new Date();
  const { publisher, projectDir, run } = options;
  let share = readShares(projectDir).find(
    (entry) => entry.run === run && entry.target === publisher.target,
  );
  if (share?.paused === true) {
    return {
      kind: 'refused',
      share,
      refusal: {
        code: SHARE_PAUSED,
        message: `the share of run ${run} to ${publisher.target} is paused; nothing was pushed. Run mycs share resume when the user wants it to update again`,
      },
    };
  }
  const snapshot = options.snapshot();
  const refusal = termRefusal(snapshot, options.settings, options.settingsFile);
  if (refusal !== null) return { kind: 'refused', share, refusal };
  const hash = contentHash(snapshot);
  if (share !== undefined && share.pushed_hash === hash && options.force !== true) {
    return { kind: 'unchanged', share };
  }
  const created = share === undefined;
  if (share === undefined) {
    const id = newShareId();
    const days = options.settings?.expire_days ?? DEFAULT_EXPIRE_DAYS;
    share = {
      id,
      run,
      target: publisher.target,
      url: publisher.url(id),
      location: publisher.location(id),
      created_at: now.toISOString(),
      expires_at: new Date(now.getTime() + days * 86_400_000).toISOString(),
      pushed_at: null,
      pushed_hash: null,
      paused: false,
      files: [],
    };
    const fresh = share;
    updateShares(projectDir, (shares) => [...shares, fresh]);
  }
  let result: Awaited<ReturnType<Publisher['push']>>;
  try {
    result = await publisher.push(snapshot, share.id, new Set(share.files));
  } catch (error) {
    // A media file changed on disk: run.json was not written, so the target keeps its last copy.
    if (!(error instanceof SnapshotRefused)) throw error;
    return { kind: 'refused', share, refusal: { code: error.code, message: error.message } };
  }
  const pushed =
    updateShare(projectDir, share.id, (entry) => ({
      ...entry,
      pushed_at: now.toISOString(),
      pushed_hash: hash,
      files: [...new Set([...entry.files, ...result.paths])].sort(),
    })) ?? share;
  return { kind: 'pushed', share: pushed, created, written: result.written.length };
}
