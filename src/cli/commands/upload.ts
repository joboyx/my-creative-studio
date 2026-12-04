import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Command, Option } from 'commander';
import { resolveKeys } from '../../core/keys.js';
import { readAssets } from '../../core/log.js';
import {
  UPLOAD_PLATFORMS,
  type UploadPlatform,
  checkUploadEnabled,
  checkUploadable,
} from '../../core/rules/upload.js';
import { shippingHash } from '../../core/rules/delivery.js';
import type { Author } from '../../core/schema/event.js';
import { rememberSecret } from '../../core/secrets.js';
import type { AssetRecord } from '../../core/schema/asset.js';
import { copyAssetFile } from '../../core/tools/assets.js';
import { checkWrite } from '../../core/writer.js';
import { contentTypeOf } from '../../core/content-type.js';
import { UPLOAD_PRIVACY, UploadAuthError, type UploadPrivacy } from '../../tools/upload/adapter.js';
import { UPLOAD_ADAPTERS } from '../../tools/upload/index.js';
import { type RunContext, append, runContext, runState } from '../context.js';
import { byOption, example } from '../help.js';
import { Refusal, printEvent } from '../output.js';
import { homeSettingsFile } from './snapshot.js';

interface UploadOptions {
  to: UploadPlatform;
  title: string;
  description?: string;
  privacy: UploadPrivacy;
  by: Author;
}

/**
 * The `upload.start` event of one upload, written only when the token is found.
 */
interface UploadStart {
  run: string;
  by: Author;
  type: 'upload.start';
  data: { asset: string; platform: UploadPlatform; privacy: UploadPrivacy };
}

/**
 * Registers `mycs upload <asset_id> --to <platform> --title <title> --by user`: the upload
 * add-on. It posts a delivered file to a platform in the user's name, only when the user turned
 * the add-on on for that platform in the home settings and said go, and records the platform's id
 * and address in the log.
 */
export function register(program: Command): void {
  const command = program
    .command('upload')
    .description(
      'Post a delivered file to a platform in the user\'s name (an add-on the user turns on in the home settings; each upload needs the user\'s go); prints {"platform","video_id","url"}',
    )
    .argument(
      '<asset_id>',
      'the delivered file (the asset_id deliver.platform or deliver.file printed)',
    )
    .addOption(
      new Option('--to <platform>', 'the platform')
        .choices([...UPLOAD_PLATFORMS])
        .makeOptionMandatory(),
    )
    .requiredOption('--title <title>', 'the title of the post, as the user gave or approved it')
    .option('--description <text>', 'the description of the post', '')
    .addOption(
      new Option('--privacy <privacy>', 'who can see the post at first')
        .choices([...UPLOAD_PRIVACY])
        .default('private'),
    )
    .addOption(byOption(true))
    .action(async (asset: string, options: UploadOptions, self: Command) => {
      const context = runContext(self);
      const settingsFile = homeSettingsFile(context);
      const platform = options.to;

      const enabled = checkUploadEnabled(
        context.settings.upload?.platforms,
        platform,
        settingsFile,
      );
      if (!enabled.ok) throw new Refusal(enabled.code, enabled.message);
      const start: UploadStart = {
        run: context.run,
        by: options.by,
        type: 'upload.start',
        data: { asset, platform, privacy: options.privacy },
      };
      // The user's go comes first: an agent-authored upload is refused with needs_user.
      const authority = checkWrite(context, start);
      if (authority !== null) throw new Refusal(authority.code, authority.message);
      const state = runState(context);
      const decision = checkUploadable(state, asset, platform);
      if (!decision.ok) throw new Refusal(decision.code, decision.message);
      const record = readAssets(context.projectDir).find((item) => item.id === asset);
      if (record === undefined) throw new Error(`the delivered file ${asset} has no asset record`);
      /*
       * Only the file the run delivered goes up: it is copied once into a private folder, the
       * copy is checked, and the copy is what is sent, so a file swapped on disk after the check
       * never goes up.
       */
      const scratch = mkdtempSync(join(tmpdir(), 'mycs-upload-'));
      try {
        const file = copyAssetFile(
          context.projectDir,
          record,
          shippingHash(state, asset, record.hash),
          scratch,
        );
        if (!file.ok) throw new Refusal(file.code, file.message);
        await sendUpload(context, start, options, record, file.file, settingsFile);
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    });
  example(
    command,
    'mycs upload as_01JD0000000000000000000009 --to youtube --title "Launch day, in 30 seconds" --by user',
  );
}

/**
 * Sends `file`, the checked copy of the delivered asset `record`, to the platform of `options`
 * with the user's token, and records `start`, then `upload.done` or a warning.
 */
async function sendUpload(
  context: RunContext,
  start: UploadStart,
  options: UploadOptions,
  record: AssetRecord,
  file: string,
  settingsFile: string,
): Promise<void> {
  const { asset, platform } = start.data;
  const adapter = UPLOAD_ADAPTERS[platform];
  const { keys } = resolveKeys([adapter.tokenEnv], {
    env: process.env,
    keysCommand: context.settings.keys_command,
    home: context.home,
    settingsFile,
  });
  const token = keys[adapter.tokenEnv];
  if (token === undefined) {
    throw new Refusal(
      'upload_not_authorised',
      `No ${adapter.label} token: ${adapter.tokenEnv} is not in the environment and keys_command did not print it. The user sets it (${adapter.tokenHelp}), in the environment or through keys_command in ${settingsFile}; never ask for the token in chat. Then run the upload again.`,
    );
  }
  rememberSecret(token);

  append(context, start);
  let result: { id: string; url: string };
  try {
    result = await adapter.upload({
      file,
      contentType: contentTypeOf(record.path),
      title: options.title,
      description: options.description ?? '',
      privacy: options.privacy,
      aiMade: record.rights.ai_made,
      token,
    });
  } catch (error) {
    append(context, {
      run: context.run,
      by: 'studio',
      type: 'warn',
      data: {
        source: 'upload',
        message: `the upload of ${asset} to ${platform} failed: ${(error as Error).message}`,
      },
    });
    if (error instanceof UploadAuthError) {
      throw new Refusal(
        'upload_not_authorised',
        `${adapter.label} refused the token (${error.message}). The user renews ${adapter.tokenEnv} (${adapter.tokenHelp}); then run the upload again.`,
      );
    }
    throw error;
  }
  const done = append(context, {
    run: context.run,
    by: 'studio',
    type: 'upload.done',
    data: { asset, platform, id: result.id, url: result.url },
  });
  printEvent(done, {
    asset,
    platform,
    video_id: result.id,
    url: result.url,
    privacy: options.privacy,
  });
}
