import { redactText } from '../core/secrets.js';

/**
 * Prints one JSON object as one line on stdout: the result an agent parses. A provider key this
 * process read is replaced (see `redactText`).
 */
export function printJson(value: object): void {
  process.stdout.write(`${redactText(JSON.stringify(value))}\n`);
}

/**
 * Prints one JSON object as one line on stderr, with every provider key this process read
 * replaced: an error from a provider can quote the request.
 */
export function printJsonError(value: object): void {
  process.stderr.write(`${redactText(JSON.stringify(value))}\n`);
}
