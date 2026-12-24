import { monotonicFactory } from 'ulid';
import { z } from 'zod';

/*
 * Ids carry a short prefix that names the kind of thing: ev_ (event), as_ (asset), ck_ (check),
 * nt_ (note), wk_ (piece of work). The studio makes event, asset, check and work ids from a ULID (26
 * Crockford base-32 characters), so they sort by creation time. Asset, check, note and work ids from
 * other writers only need the prefix and letters or digits.
 */
const nextUlid = monotonicFactory();

/**
 * An event id: `ev_` and a ULID.
 */
export const eventId = z.string().regex(/^ev_[0-9A-HJKMNP-TV-Z]{26}$/, 'must be ev_ and a ULID');

/**
 * An asset id: `as_` and letters or digits.
 */
export const assetId = z.string().regex(/^as_[0-9A-Za-z]+$/, 'must be as_ and letters or digits');

/**
 * A check id: `ck_` and letters or digits.
 */
export const checkId = z.string().regex(/^ck_[0-9A-Za-z]+$/, 'must be ck_ and letters or digits');

/**
 * A review note id: `nt_` and letters or digits.
 */
export const noteId = z.string().regex(/^nt_[0-9A-Za-z]+$/, 'must be nt_ and letters or digits');

/**
 * The id of a piece of work: `wk_` and letters or digits.
 */
export const workId = z.string().regex(/^wk_[0-9A-Za-z]+$/, 'must be wk_ and letters or digits');

/**
 * A lesson id: `ls_` and 8 lowercase hex digits of the hash of its craft note and its text, so
 * the same lesson has the same id in every layer and every run.
 */
export const lessonId = z.string().regex(/^ls_[0-9a-f]{8}$/, 'must be ls_ and 8 hex digits');

/**
 * Makes a new event id. Ids made in one process sort in the order they were made.
 */
export function newEventId(): string {
  return `ev_${nextUlid()}`;
}

/**
 * Makes a new asset id.
 */
export function newAssetId(): string {
  return `as_${nextUlid()}`;
}

/**
 * Makes a new check id.
 */
export function newCheckId(): string {
  return `ck_${nextUlid()}`;
}

/**
 * Makes a new review note id.
 */
export function newNoteId(): string {
  return `nt_${nextUlid()}`;
}

/**
 * Makes a new id for a piece of work.
 */
export function newWorkId(): string {
  return `wk_${nextUlid()}`;
}
