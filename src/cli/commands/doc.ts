import { readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { Argument, type Command } from 'commander';
import { checkBlockBody } from '../../core/schema/blocks.js';
import { type BlockType, blockType } from '../../core/schema/event.js';
import { append, runContext } from '../context.js';
import { example } from '../help.js';
import { CliError, printEvent } from '../output.js';

/*
 * A `.json` file is the block body as data; any other file (Markdown, HTML, text) is its text.
 */
function readBody(file: string): unknown {
  const path = resolve(file);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new CliError(
      `cannot read ${path}: ${(error as Error).message}`,
      'pass --file with the path of an existing file',
    );
  }
  if (extname(path).toLowerCase() !== '.json') return text;
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new CliError(
      `${path} is not valid JSON: ${(error as Error).message}`,
      'fix the JSON, or give the file another extension to store it as text',
    );
  }
}

/**
 * Registers `mycs doc put`: writes a composed block (brief, concepts, storyboard, ...).
 */
export function register(program: Command): void {
  const group = program.command('doc').description('Write composed blocks');
  example(group, 'mycs doc put brief brief --file work/brief.json --title Brief');

  const put = group
    .command('put')
    .description('Write or replace a composed block from a file (.json is data, else text)')
    .addArgument(new Argument('<block>', 'the block type').choices(blockType.options))
    .argument('<id>', 'the block id; a later put with the same id replaces it')
    .requiredOption('--file <path>', 'the file with the block body')
    .option('--title <title>', 'the block title')
    .action(
      (block: BlockType, id: string, options: { file: string; title?: string }, self: Command) => {
        const context = runContext(self);
        const body = readBody(options.file);
        const check = checkBlockBody(block, body);
        if (!check.ok) {
          throw new CliError(
            `invalid ${block} body in ${options.file}: ${check.problems}`,
            `fix the body to match $defs.${block} in schemas/blocks.schema.json; see mycs doc put --help`,
          );
        }
        const data = {
          block,
          id,
          body,
          ...(options.title === undefined ? {} : { title: options.title }),
        };
        const event = append(context, { run: context.run, by: 'agent', type: 'doc.put', data });
        printEvent(event, { block, block_id: id });
      },
    );
  example(
    put,
    'mycs doc put brief brief --file work/brief.json   # {goal, audience?, platform?, length?, must_keep?, must_avoid?, rights?, workflow?, questions?: [{text}]}; each value but questions is one text, not a list',
    'mycs doc put concepts concepts --file work/concepts.json   # {concepts: [{id, title, pitch}]}, 1 to 3',
    'mycs doc put storyboard plan --file work/plan.json   # {rows: [{id, title, in_s?, out_s?, hook?, why?, crop_x?, deliverable?}], deliverables?: [{id, title, length_s}]}',
    'mycs doc put card notes --file work/notes.md   # Markdown text',
    'mycs doc put html timeline --file work/timeline.html   # one HTML document',
  );
}
