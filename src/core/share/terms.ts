/**
 * Where a private term was found in a snapshot. The term itself is never part of it: a term can
 * be a secret, and this goes to the terminal and the run's log.
 */
export interface TermMatch {
  /**
   * The position of the term in `share.private_terms`, from 0.
   */
  term: number;
  /**
   * The snapshot file, such as `run.json`.
   */
  file: string;
  /**
   * Where in the file, such as `events[12] (say) data.text`; empty for a whole text file.
   */
  at: string;
}

/**
 * One text of a snapshot to check: a JSON value (run.json) or a text file (an html block frame).
 */
export interface CheckedText {
  /**
   * The snapshot file.
   */
  file: string;
  /**
   * The parsed JSON value, or the text.
   */
  value: unknown;
}

/*
 * The name of one step into a JSON value: an array index, with the event type for an event of
 * run.json, or an object key.
 */
function step(path: string, key: string | number, value: unknown): string {
  if (typeof key === 'number') {
    // An event names its type and id, so the user finds it in the run's log.
    const event =
      path === 'events' && typeof value === 'object' && value !== null
        ? (value as { type?: unknown; id?: unknown })
        : undefined;
    const named =
      event === undefined
        ? ''
        : ` (${[event.type, event.id].filter(Boolean).map(String).join(' ')})`;
    return `${path}[${key}]${named}`;
  }
  return path === '' ? key : `${path}.${key}`;
}

function* strings(value: unknown, path: string): Generator<{ at: string; text: string }> {
  if (typeof value === 'string') {
    yield { at: path, text: value };
  } else if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) yield* strings(item, step(path, index, item));
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      yield { at: step(path, key, item), text: key };
      yield* strings(item, step(path, key, item));
    }
  }
}

/**
 * Finds the first private term in the texts of a snapshot, case-insensitive. Every string value
 * and every object key is checked. Returns null when none is found or the list is empty.
 */
export function findPrivateTerm(
  texts: readonly CheckedText[],
  terms: readonly string[],
): TermMatch | null {
  const lowered = terms.map((term) => term.toLowerCase());
  if (lowered.length === 0) return null;
  for (const { file, value } of texts) {
    for (const { at, text } of strings(value, '')) {
      const lower = text.toLowerCase();
      const term = lowered.findIndex((entry) => entry !== '' && lower.includes(entry));
      if (term !== -1) return { term, file, at };
    }
  }
  return null;
}

/**
 * The refusal message of a snapshot that holds a private term: where it is and the step that
 * unblocks the push. It names the term by its place in the list, never by its text.
 */
export function privateTermMessage(match: TermMatch, settingsFile: string): string {
  const where = match.at === '' ? match.file : `${match.file} ${match.at}`;
  return (
    `the snapshot holds share.private_terms[${match.term}] at ${where}; nothing was pushed and the ` +
    `last good copy stays. The run's log cannot be edited, so if that text may be shared, take the ` +
    `term out of share.private_terms in ${settingsFile} and run the command again; else do not ` +
    `share this run`
  );
}
