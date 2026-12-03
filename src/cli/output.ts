import { type Command, CommanderError, InvalidArgumentError } from 'commander';
import { CraftError } from '../core/craft.js';
import { InputError } from '../core/input-error.js';
import { WorkflowError } from '../core/workflows.js';
import { LogLockError } from '../core/log-lock.js';
import { RunFormatError } from '../core/log.js';
import { redactText } from '../core/secrets.js';
import { SettingsError } from '../core/settings/load.js';
import { S3Error } from '../core/share/s3.js';
import { KeysError } from '../core/keys.js';
import { ShareError } from '../core/share/targets.js';
import { ZipTooLargeError } from '../core/share/zip.js';
import { ToolFailure } from '../core/tools/contract.js';
import { TunnelError } from '../server/tunnel.js';

/**
 * The exit code of a command that a studio rule refused (for example a paid call before the
 * concept and budget are approved).
 */
export const EXIT_REFUSED = 3;

/**
 * An error the user or agent can fix: the message says what is wrong, the hint says what to do.
 */
export class CliError extends Error {
  /**
   * What to do next, as one line.
   */
  readonly hint: string;

  /**
   * Makes the error.
   */
  constructor(message: string, hint: string) {
    super(message);
    this.name = 'CliError';
    this.hint = hint;
  }
}

/**
 * A studio rule refused the command. It prints `{"refused": true, "code", "message"}` on stdout
 * and exits with `EXIT_REFUSED`.
 */
export class Refusal extends Error {
  /**
   * The rule code, for code that branches on it.
   */
  readonly code: string;

  /**
   * Makes the refusal.
   */
  constructor(code: string, message: string) {
    super(message);
    this.name = 'Refusal';
    this.code = code;
  }
}

/**
 * Prints one JSON object as one line on stdout: the result an agent parses. A provider key this
 * process read is replaced (see `redactText`).
 */
export function printJson(value: object): void {
  process.stdout.write(`${redactText(JSON.stringify(value))}\n`);
}

/**
 * Prints the result of a command that wrote one event: the run, the event type and id, and any
 * extra fields of that command.
 */
export function printEvent(event: { run: string; type: string; id: string }, extra = {}): void {
  printJson({ run: event.run, type: event.type, id: event.id, ...extra });
}

/**
 * Prints one JSON object as one line on stderr, with every provider key this process read
 * replaced: an error from a provider can quote the request.
 */
export function printJsonError(value: object): void {
  process.stderr.write(`${redactText(JSON.stringify(value))}\n`);
}

/*
 * A plain decimal: digits, then an optional point and digits. `Number` alone would also take
 * `0x10`, `1e3` and `Infinity`, which no one means as a dollar amount.
 */
const PLAIN_DECIMAL = /^\d+(\.\d+)?$/;

/**
 * Parses a dollar amount option: a plain decimal of 0 or more, such as `12` or `1.20`.
 */
export function parseUsd(value: string): number {
  if (!PLAIN_DECIMAL.test(value)) {
    throw new InvalidArgumentError('must be a dollar amount such as 12 or 1.20.');
  }
  return Number(value);
}

/**
 * Parses a number option that must be more than 0, such as seconds.
 */
export function parsePositive(value: string): number {
  const number = Number(value);
  if (value.trim() === '' || !Number.isFinite(number) || number <= 0) {
    throw new InvalidArgumentError('must be a number more than 0.');
  }
  return number;
}

/**
 * Parses a number option, such as a time in seconds: a finite number, 0 or negative allowed.
 */
export function parseNumber(value: string): number {
  const number = Number(value);
  if (value.trim() === '' || !Number.isFinite(number)) {
    throw new InvalidArgumentError('must be a number.');
  }
  return number;
}

/**
 * Parses a text option that must not be empty, such as a slot name.
 */
export function parseNonEmpty(value: string): string {
  if (value.trim() === '') throw new InvalidArgumentError('must not be empty.');
  return value;
}

/*
 * The command the arguments name, for example `gate open`, so a usage error can point to its
 * help. Options and their values are skipped: a token counts only when it names a subcommand.
 */
function commandAt(program: Command, args: readonly string[]): { path: string; command: Command } {
  const names: string[] = [];
  let current = program;
  for (const arg of args) {
    const sub = current.commands.find((command) => command.name() === arg);
    if (sub === undefined) continue;
    names.push(arg);
    current = sub;
  }
  return { path: names.join(' '), command: current };
}

/**
 * Prints an error the way the CLI contract says and returns the exit code: a refusal on stdout
 * with code 3, a help or version request with code 0, anything else as
 * `{"error", "hint"}` on stderr with code 1.
 */
export function reportError(error: unknown, program: Command, args: readonly string[]): number {
  if (error instanceof Refusal) {
    printJson({ refused: true, code: error.code, message: error.message });
    return EXIT_REFUSED;
  }
  if (error instanceof CommanderError) {
    // --help and --version end with exit code 0.
    if (error.exitCode === 0) return 0;
    const { path, command } = commandAt(program, args);
    const name = path === '' ? 'mycs' : `mycs ${path}`;
    // A group called with no subcommand (`mycs run`); commander's own help text is switched off.
    if (error.code === 'commander.help') {
      const subcommands = command.commands.map((sub) => sub.name());
      printJsonError({
        error: `${name} needs a command`,
        hint: `use ${name} <${subcommands.join('|')}>; see ${name} --help`,
      });
      return 1;
    }
    printJsonError({
      error: error.message.replace(/^error: /, '').replaceAll('\n', ' '),
      hint: `run mycs ${path === '' ? '' : `${path} `}--help for the usage`,
    });
    return 1;
  }
  if (
    error instanceof CliError ||
    error instanceof ToolFailure ||
    error instanceof CraftError ||
    error instanceof WorkflowError ||
    error instanceof ShareError ||
    error instanceof KeysError ||
    error instanceof TunnelError ||
    error instanceof InputError
  ) {
    printJsonError({ error: error.message, hint: error.hint });
    return 1;
  }
  if (error instanceof S3Error) {
    printJsonError({
      error: error.message,
      hint: 'check share.endpoint, share.bucket and the keys, then run mycs share doctor',
    });
    return 1;
  }
  if (error instanceof ZipTooLargeError) {
    printJsonError({
      error: error.message,
      hint: 'share the folder: run mycs snapshot without --zip',
    });
    return 1;
  }
  if (error instanceof LogLockError) {
    printJsonError({
      error: error.message,
      hint: `run the command again; if no mycs command is running, delete ${error.file}`,
    });
    return 1;
  }
  if (error instanceof SettingsError) {
    printJsonError({ error: error.message, hint: 'fix or remove the setting the error names' });
    return 1;
  }
  if (error instanceof RunFormatError) {
    printJsonError({
      error: error.message,
      hint:
        error.line !== undefined && error.file !== undefined
          ? `fix or remove line ${error.line} of ${error.file}`
          : 'check the values against the command help (mycs <command> --help)',
    });
    return 1;
  }
  printJsonError({
    error: error instanceof Error ? error.message : String(error),
    hint: 'an unexpected error; report it with the command you ran',
  });
  return 1;
}
