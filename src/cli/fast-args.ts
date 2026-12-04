/*
 * The argument reader of the fast paths (`status-fast.ts`, `read-fast.ts`): it accepts only the
 * plain forms of one command and returns null for anything else, so the full CLI handles the
 * call and gives its own answer, help or error.
 */

/**
 * The shape of the plain forms of one command.
 */
export interface PlainForm {
  /**
   * The command words, in order, such as `['note', 'list']`.
   */
  words: readonly string[];
  /**
   * The options with no value, such as `--json`.
   */
  flags: readonly string[];
  /**
   * The options with one value, such as `--deliverable`; the value may not be empty.
   */
  values: readonly string[];
}

/**
 * A plain call: the global options and the options of the command.
 */
export interface PlainCall {
  /**
   * The `--project` folder, as given.
   */
  project?: string;
  /**
   * The `--run` id.
   */
  run?: string;
  /**
   * The flags given.
   */
  flags: Set<string>;
  /**
   * The values of the options with a value, by option name (`--deliverable`).
   */
  values: Map<string, string>;
}

/**
 * Reads a plain call of `form`: its words in order, with its flags and options after the words,
 * and the global options `--project <dir>` and `--run <id>` anywhere (each also as
 * `--name=<value>`). Returns null for anything else: help, another option, an extra argument, a
 * missing or empty value, or a value that looks like an option.
 */
export function plainCall(args: readonly string[], form: PlainForm): PlainCall | null {
  const call: PlainCall = { flags: new Set(), values: new Map() };
  let word = 0;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (word < form.words.length && arg === form.words[word]) {
      word += 1;
      continue;
    }
    const after = word === form.words.length;
    if (after && form.flags.includes(arg)) {
      call.flags.add(arg);
      continue;
    }
    const option = /^(--[a-z-]+)(?:=(.*))?$/s.exec(arg);
    if (option === null) return null;
    const name = option[1]!;
    const global = name === '--project' || name === '--run';
    if (!global && !(after && form.values.includes(name))) return null;
    const value = option[2] ?? args[(i += 1)];
    // A missing value, or one that looks like an option, is the full CLI's error to report.
    if (value === undefined || (option[2] === undefined && value.startsWith('-'))) return null;
    if (global) {
      call[name === '--project' ? 'project' : 'run'] = value;
    } else {
      if (value === '') return null;
      call.values.set(name, value);
    }
  }
  return word === form.words.length ? call : null;
}
