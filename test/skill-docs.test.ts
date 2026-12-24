import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, posix, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUNDLE } from './cli/bundle.js';
import { SLOW } from './slow.js';

const HELP_DUMP = fileURLToPath(new URL('../dist/test/help.mjs', import.meta.url));

/*
 * The agent docs (skills/my-creative-studio/**\/*.md, workflows/*.md, craft/**\/*.md, README.md) name mycs commands with
 * their flags. An agent runs them as written, so each one must exist in the built CLI, and each
 * flag, flag value and argument with a fixed set of values must match the command's --help. This
 * reads every `mycs …` line of a code block and every inline `mycs …` span, and checks it against
 * --help.
 */

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

function markdownIn(folder: string): string[] {
  return readdirSync(join(repoRoot, folder), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.md'))
    .map((name) => `${folder}/${name.split(sep).join('/')}`)
    .sort();
}

// The skill: SKILL.md and the files it tells the agent to read at some moments.
const skillDocs = markdownIn('skills');

// The docs that must name commands: the skill, the README and the workflows.
const commandDocs = [...skillDocs, 'README.md', ...markdownIn('workflows')];

// Every doc whose commands are checked; a craft note may name none.
const docs = [...commandDocs, ...markdownIn('craft')];

/**
 * One option of a command, as its --help shows it.
 */
interface HelpOption {
  takesValue: boolean;
  choices?: string[];
}

/**
 * What --help says about one command: its options, and its arguments in order.
 */
interface CommandHelp {
  options: Map<string, HelpOption>;
  args: { choices?: string[] }[];
}

/*
 * The --help text of every command, by command path, read once from one process
 * (test/fixtures/help-dump/, built by test/global-setup.ts from the program the CLI runs). Starting
 * the CLI once per command took over 30 s for SKILL.md alone on a Windows runner.
 */
const helpTexts = ((): Record<string, string> => {
  const result = spawnSync(process.execPath, [HELP_DUMP], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`the help dump failed: ${result.stderr}`);
  return JSON.parse(result.stdout) as Record<string, string>;
})();

function help(path: readonly string[]): string {
  const text = helpTexts[path.join(' ')];
  if (text === undefined) throw new Error(`no help for mycs ${path.join(' ')}`);
  return text;
}

// The entries of one help section ("Options:", "Arguments:"), each with its wrapped lines joined.
function sectionEntries(text: string, title: string): string[] {
  const start = text.indexOf(`\n${title}\n`);
  if (start === -1) return [];
  const body = text.slice(start + title.length + 2).split('\n\n')[0] ?? '';
  const entries: string[] = [];
  for (const line of body.split('\n')) {
    if (/^ {2}\S/.test(line)) entries.push(line.trim());
    else if (entries.length > 0) entries[entries.length - 1] += ` ${line.trim()}`;
  }
  return entries;
}

function choicesOf(entry: string): string[] | undefined {
  const match = /\(choices: ([^)]*)\)/.exec(entry);
  return match?.[1]?.split(', ').map((choice) => choice.replace(/"/g, ''));
}

const helpCache = new Map<string, CommandHelp>();

function commandHelp(path: readonly string[]): CommandHelp {
  const key = path.join(' ');
  const cached = helpCache.get(key);
  if (cached !== undefined) return cached;
  const text = help(path);
  const options = new Map<string, HelpOption>();
  for (const entry of sectionEntries(text, 'Options:')) {
    const match = /^(?:-\w, )?(--[a-z0-9-]+)( <[^>]+>)?/.exec(entry);
    if (match?.[1] !== undefined) {
      options.set(match[1], { takesValue: match[2] !== undefined, choices: choicesOf(entry) });
    }
  }
  const args = sectionEntries(text, 'Arguments:').map((entry) => ({ choices: choicesOf(entry) }));
  const parsed = { options, args };
  helpCache.set(key, parsed);
  return parsed;
}

// The options that every command takes, with a value: `--project` and `--run` of mycs itself.
const globalOptions = new Map(
  [...commandHelp([]).options].filter(([, { takesValue }]) => takesValue),
);

// The command paths of the CLI (`init`, `run start`, `gate open`): the flat list of mycs --help.
const commandPaths = sectionEntries(help([]), 'Commands:').map((entry) =>
  entry
    .split(/\s+/)
    .filter((word, index, words) =>
      words.slice(0, index + 1).every((w) => /^[a-z][\w.-]*$/.test(w)),
    )
    .join(' '),
);

// Splits a shell line into words: quotes group words and are removed; `#` starts a comment;
// `&&`, `|` and `;` end the command.
function shellWords(line: string): string[] {
  const words: string[] = [];
  for (const match of line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
    const bare = match[3];
    if (bare !== undefined && (bare.startsWith('#') || ['&&', '|', ';'].includes(bare))) break;
    words.push(match[1] ?? match[2] ?? bare ?? '');
  }
  return words;
}

const isPlaceholder = (word: string) => /^<.*>$/.test(word) || word === '…' || word === '...';

/**
 * Every `mycs …` command named in a doc: the lines of its code blocks and its inline spans.
 */
function docCommands(file: string): string[] {
  const text = readFileSync(join(repoRoot, file), 'utf8');
  const commands: string[] = [];
  let inFence = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      const command = line.trim().replace(/^\$ /, '');
      if (command.startsWith('mycs ')) commands.push(command);
      continue;
    }
    for (const span of line.matchAll(/`(mycs [^`]+)`/g)) commands.push(span[1] as string);
  }
  return commands;
}

/**
 * Checks one doc command against the CLI help; returns the problems, or an empty list.
 */
function problems(command: string): string[] {
  const words = shellWords(command).slice(1);
  const path =
    commandPaths
      .filter((candidate) => {
        const parts = candidate.split(' ');
        return parts.every((part, index) => words[index] === part);
      })
      .sort((a, b) => b.length - a.length)[0] ?? '';
  if (path === '') {
    // The top-level help or version, or any command (`mycs <command> --help`).
    const first = words[0] ?? '';
    if (['--help', '-h', '--version', '-V'].includes(first) || isPlaceholder(first)) return [];
    // A group with a placeholder command, such as `mycs run <tool> --help`.
    const group = first;
    const isGroup = commandPaths.some((candidate) => candidate.startsWith(`${group} `));
    return isGroup && isPlaceholder(words[1] ?? '') ? [] : [`no command "${words.join(' ')}"`];
  }
  const parts = path.split(' ');
  const { options, args } = commandHelp(parts);
  const found: string[] = [];
  const positionals: string[] = [];
  const rest = words.slice(parts.length);
  for (let index = 0; index < rest.length; index += 1) {
    const word = rest[index] as string;
    if (word === '--help' || word === '-h') continue;
    if (word.startsWith('--')) {
      const option = options.get(word) ?? globalOptions.get(word);
      if (option === undefined) {
        found.push(`mycs ${path} has no option ${word}`);
        continue;
      }
      if (!option.takesValue) continue;
      index += 1;
      const value = rest[index] ?? '';
      if (
        option.choices !== undefined &&
        !isPlaceholder(value) &&
        !option.choices.includes(value)
      ) {
        found.push(`mycs ${path} ${word} takes ${option.choices.join('|')}, not "${value}"`);
      }
      continue;
    }
    if (word !== '…' && word !== '...') positionals.push(word);
  }
  positionals.forEach((value, index) => {
    const choices = args[index]?.choices;
    if (choices !== undefined && !isPlaceholder(value) && !choices.includes(value)) {
      found.push(`mycs ${path} argument ${index + 1} takes ${choices.join('|')}, not "${value}"`);
    }
  });
  return found;
}

describe('the commands in the agent docs', () => {
  it('finds commands in every doc', () => {
    for (const doc of commandDocs) expect(docCommands(doc).length, doc).toBeGreaterThan(0);
  });

  it(
    'reads the same help as mycs <command> --help of the CLI users run',
    () => {
      for (const path of [[], ['gate', 'open'], ['run', 'start']]) {
        const result = spawnSync(process.execPath, [BUNDLE, ...path, '--help'], {
          encoding: 'utf8',
        });
        expect(result.status, `mycs ${path.join(' ')} --help`).toBe(0);
        // --help prints the help text, then the examples and notes added after it.
        expect(result.stdout.startsWith(help(path)), `mycs ${path.join(' ')} --help`).toBe(true);
      }
    },
    SLOW.timeout,
  );

  it.each(docs)('match the CLI help in %s', (doc) => {
    const wrong = docCommands(doc).flatMap((command) =>
      problems(command).map((problem) => `${command}\n    ${problem}`),
    );
    expect(wrong).toEqual([]);
  });

  it('reports a command, a flag and a value that the CLI does not have', () => {
    expect(problems('mycs gate opne final')).toEqual(['no command "gate opne final"']);
    expect(problems('mycs gate open final --titel "Ship?"')).toEqual([
      'mycs gate open has no option --titel',
    ]);
    expect(problems('mycs run start --title T --size medium')).toEqual([
      'mycs run start --size takes quick|standard|full, not "medium"',
    ]);
    expect(problems('mycs stage W9')).toEqual([
      'mycs stage argument 1 takes W0|W1|W2|W3|W4|W5|W6|W7, not "W9"',
    ]);
  });
});

describe('the sections of the skill', () => {
  // The skill points to its parts by number ("section 5"), so the numbered sections count 1, 2, 3 in order.
  it('are numbered once each, in order', () => {
    const text = readFileSync(join(repoRoot, 'skills/my-creative-studio/SKILL.md'), 'utf8');
    const numbers = [...text.matchAll(/^## (\d+)\. /gm)].map((match) => Number(match[1]));
    expect(numbers.length).toBeGreaterThan(0);
    expect(numbers).toEqual(numbers.map((_, index) => index + 1));
  });

  it('name every reference file, and every link of the skill and the workflows leads to a file', () => {
    const links = (doc: string) =>
      [...readFileSync(join(repoRoot, doc), 'utf8').matchAll(/\]\(([^)#:]+\.md)\)/g)].map((match) =>
        posix.join(posix.dirname(doc), match[1] as string),
      );
    const named = links('skills/my-creative-studio/SKILL.md');
    const references = skillDocs.filter((doc) => doc.includes('/references/'));

    expect(references.length).toBeGreaterThan(0);
    expect(named).toEqual(expect.arrayContaining(references));
    for (const doc of [...skillDocs, ...markdownIn('workflows')]) {
      for (const link of links(doc)) {
        expect(existsSync(join(repoRoot, link)), `${doc} links ${link}`).toBe(true);
      }
    }
  });
});
