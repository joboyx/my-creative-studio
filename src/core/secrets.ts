/**
 * The provider keys this process has read, so every writer can strip them.
 *
 * A key is read once (from its environment variable or `keys_command`) and registered here. The
 * log writers (`appendEvent`, `appendAsset`), the CLI output and the tool failures pass their
 * text through `redactText` or `redactValue`, so a key that reaches a prompt, a provider error or
 * a hook never lands in the events, the asset records, the logs or a share made from them.
 *
 * This module has no Node import, so the browser-safe core may use it.
 *
 * @module
 */

/**
 * The text that replaces a key.
 */
export const REDACTED = '[redacted]';

/*
 * A key shorter than this is not registered: replacing a 3-letter string everywhere would break
 * ordinary text, and no provider issues keys that short.
 */
const MIN_SECRET_LENGTH = 8;

const secrets = new Set<string>();

/**
 * Registers a key value, so later writes replace it with `REDACTED`.
 */
export function rememberSecret(value: string): void {
  const trimmed = value.trim();
  if (trimmed.length >= MIN_SECRET_LENGTH) secrets.add(trimmed);
}

/*
 * A key that a provider echoes masked in its error, such as `sk-ab12****…****cd34`: the start
 * and the end of the real key around four or more asterisks.
 */
const MASKED_KEY = /[\w-]*\*{4,}[\w-]*/g;

/**
 * Replaces every registered key in a text, and every masked echo of a key, with `REDACTED`.
 */
export function redactText(text: string): string {
  if (secrets.size === 0) return text;
  let result = text;
  for (const secret of secrets) result = result.replaceAll(secret, REDACTED);
  return result.replace(MASKED_KEY, REDACTED);
}

/**
 * Returns a copy of a JSON-like value with every registered key in its strings replaced. A value
 * with no key in it is returned as it is.
 */
export function redactValue<T>(value: T): T {
  if (secrets.size === 0) return value;
  if (typeof value === 'string') return redactText(value) as T;
  if (Array.isArray(value)) return value.map((item: unknown) => redactValue(item)) as T;
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redactValue(item)]),
    ) as T;
  }
  return value;
}
