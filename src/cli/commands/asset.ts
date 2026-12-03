import { existsSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { Argument, type Command, Option } from 'commander';
import { type AssetRecord, type AssetType, assetType } from '../../core/schema/asset.js';
import { addAsset, findAsset } from '../../core/tools/assets.js';
import { append, runContext, runState, unwrap } from '../context.js';
import { example } from '../help.js';
import { CliError, parseNonEmpty, printEvent, printJson } from '../output.js';

/**
 * The capability of a source the agent brings in: its copy goes to `assets/source/`.
 */
export const SOURCE_CAPABILITY = 'source';

const TYPE_BY_EXTENSION: Record<string, AssetType> = {
  '.mp4': 'video',
  '.mov': 'video',
  '.mkv': 'video',
  '.webm': 'video',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.svg': 'image',
  '.wav': 'audio',
  '.mp3': 'audio',
  '.m4a': 'audio',
  '.flac': 'audio',
  '.txt': 'text',
  '.md': 'text',
  '.json': 'text',
  '.srt': 'text',
  '.vtt': 'text',
  '.glb': 'model3d',
  '.gltf': 'model3d',
};

/**
 * Returns the record of an asset id in the project, or fails with a hint (exit 1).
 */
export function requireAsset(projectDir: string, id: string): AssetRecord {
  const record = findAsset(projectDir, id);
  if (record !== undefined) return record;
  throw new CliError(
    `no asset "${id}" in ${projectDir}`,
    'use an asset_id that mycs asset add or mycs run <tool> printed',
  );
}

interface AddOptions {
  licence: string;
  source: string;
  type?: AssetType;
  slot?: string;
}

/**
 * Registers `mycs asset add`, `mycs asset status` and `mycs asset slot`.
 */
export function register(program: Command): void {
  const group = program
    .command('asset')
    .description(
      'Bring in a source file with its rights, pick or reject an asset, or put one in a slot',
    );
  example(group, 'mycs asset add sources/talk.mp4 --licence public-domain --source "https://..."');

  const add = group
    .command('add')
    .description(
      'Bring in a source file with its rights: copies it into assets/source/ and prints its asset_id',
    )
    .argument('<file>', 'the file to bring in; it is copied, never changed')
    .requiredOption('--licence <id>', 'the licence, such as public-domain or CC-BY-4.0')
    .requiredOption('--source <url|text>', 'where the file comes from: a URL or a short text')
    .addOption(
      new Option('--type <type>', 'the media type (default: from the file extension)').choices(
        assetType.options,
      ),
    )
    .option('--slot <slot>', 'the shot or output the asset is a take for', parseNonEmpty)
    .action((file: string, options: AddOptions, self: Command) => {
      const context = runContext(self);
      const path = resolve(file);
      if (!existsSync(path) || !statSync(path).isFile()) {
        throw new CliError(`no file ${path}`, 'pass the path of an existing file');
      }
      const type = options.type ?? TYPE_BY_EXTENSION[extname(path).toLowerCase()] ?? 'other';
      const { record, added } = addAsset(context, {
        run: context.run,
        file: path,
        capability: SOURCE_CAPABILITY,
        type,
        parents: [],
        made: { tool: 'asset.add', deterministic: false },
        cost_usd: 0,
        rights: { source: options.source, licence: options.licence, ai_made: false, people: [] },
        ...(options.slot === undefined ? {} : { slot: options.slot }),
      });
      unwrap(added);
      // The same shape as the tool contract of mycs run <tool>: a source has no parents or checks.
      printJson({
        asset_id: record.id,
        path: record.path,
        type: record.type,
        cost_usd: record.cost_usd,
        parents: record.parents,
        checks: [],
      });
    });
  example(
    add,
    'mycs asset add sources/talk.mp4 --licence public-domain --source "https://example.org/talk"',
  );

  const status = group
    .command('status')
    .description('Pick or reject an asset of the run')
    .argument('<asset_id>', 'the asset (as_...)')
    .addArgument(new Argument('<status>', 'pick or reject').choices(['pick', 'reject']))
    .option('--slot <slot>', 'the slot the asset must be a take of', parseNonEmpty)
    .action(
      (asset: string, choice: 'pick' | 'reject', options: { slot?: string }, self: Command) => {
        const context = runContext(self);
        const state = runState(context);
        if (state.assets[asset] === undefined) {
          throw new CliError(
            `asset "${asset}" is not in run ${context.run}`,
            'use an asset_id that mycs asset add or mycs run <tool> printed in this run',
          );
        }
        if (options.slot !== undefined && !state.slots[options.slot]?.includes(asset)) {
          const takes = state.slots[options.slot] ?? [];
          throw new CliError(
            `asset "${asset}" is not a take of slot "${options.slot}"`,
            takes.length === 0
              ? `slot "${options.slot}" has no takes in run ${context.run}`
              : `takes of ${options.slot}: ${takes.join(', ')}`,
          );
        }
        const value = choice === 'pick' ? 'picked' : 'rejected';
        const event = append(context, {
          run: context.run,
          by: 'agent',
          type: 'asset.status',
          data: { asset, status: value },
        });
        printEvent(event, { asset, status: value });
      },
    );
  example(status, 'mycs asset status as_01JD0000000000000000000000 pick --slot clip-1');

  const slot = group
    .command('slot')
    .description(
      'Put an asset of the run that has no slot into a slot as a take (a paid output kept while a gate held its slot)',
    )
    .argument('<asset_id>', 'the asset (as_...)')
    .argument('<slot>', 'the shot or output it is a take for', parseNonEmpty)
    .action((asset: string, target: string, _options: unknown, self: Command) => {
      const context = runContext(self);
      const state = runState(context);
      if (state.assets[asset] === undefined) {
        throw new CliError(
          `asset "${asset}" is not in run ${context.run}`,
          'use an asset_id that mycs run <tool> printed in this run',
        );
      }
      const current = Object.entries(state.slots).find(([, takes]) => takes.includes(asset));
      if (current !== undefined) {
        throw new CliError(
          `asset "${asset}" is already a take of slot "${current[0]}"`,
          'an asset is a take of one slot; make a new take for another slot',
        );
      }
      // The slot write is held like any take while a gate waits (exit 3 gate_open).
      const event = append(context, {
        run: context.run,
        by: 'agent',
        type: 'asset.add',
        data: { asset, slot: target },
      });
      printEvent(event, { asset, slot: target });
    });
  example(slot, 'mycs asset slot as_01JD0000000000000000000000 shot-1');
}
