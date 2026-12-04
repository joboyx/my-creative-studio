import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { replaceFile } from '../fs-retry.js';
import { STUDIO_DIR } from '../project-folder.js';
import { shareTarget } from './settings.js';

/**
 * The record of a project's share links, relative to the project folder.
 */
export const SHARES_FILE = join(STUDIO_DIR, 'shares.json');

/**
 * One share link: a run pushed to a target under an id no one can guess (the id is the link's
 * only key).
 */
export const shareRecord = z.object({
  id: z.string().min(1),
  run: z.string().min(1),
  target: shareTarget,
  url: z.string().nullable(),
  location: z.string(),
  created_at: z.iso.datetime(),
  expires_at: z.iso.datetime(),
  pushed_at: z.iso.datetime().nullable(),
  pushed_hash: z.string().nullable(),
  paused: z.boolean(),
  files: z.array(z.string()),
});

/**
 * One share link.
 */
export type ShareRecord = z.infer<typeof shareRecord>;

const sharesFile = z.object({ shares: z.array(shareRecord) });

/**
 * Reads the share links of a project; none when the file is missing.
 */
export function readShares(projectDir: string): ShareRecord[] {
  const file = join(projectDir, SHARES_FILE);
  if (!existsSync(file)) return [];
  return sharesFile.parse(JSON.parse(readFileSync(file, 'utf8'))).shares;
}

/**
 * The one writer of `shares.json`: reads the links, applies `change` and writes the result under a
 * temp name that is renamed into place, so a reader (another mycs command, a follower) never sees
 * half a file. Returns the new list.
 */
export function updateShares(
  projectDir: string,
  change: (shares: ShareRecord[]) => ShareRecord[],
): ShareRecord[] {
  const next = change(readShares(projectDir));
  const file = join(projectDir, SHARES_FILE);
  const temp = `${file}.${randomBytes(4).toString('hex')}.part`;
  writeFileSync(temp, `${JSON.stringify({ shares: next }, null, 2)}\n`);
  // A follower reads this file every second for its paused flag.
  replaceFile(temp, file);
  return next;
}

/**
 * Changes one share link by id and returns it.
 */
export function updateShare(
  projectDir: string,
  id: string,
  change: (share: ShareRecord) => ShareRecord,
): ShareRecord | undefined {
  let updated: ShareRecord | undefined;
  updateShares(projectDir, (shares) =>
    shares.map((share) => {
      if (share.id !== id) return share;
      updated = change(share);
      return updated;
    }),
  );
  return updated;
}

/**
 * A new share id: 16 URL-safe characters (96 random bits), so a link cannot be guessed.
 */
export function newShareId(): string {
  return randomBytes(12).toString('base64url');
}
