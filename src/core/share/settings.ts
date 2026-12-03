import { z } from 'zod';

/**
 * The places a share link can point at: a folder (`dir`, for example one a web server or a sync
 * tool publishes), a user command that uploads the snapshot folder (`command`, for example rclone),
 * or any S3-compatible bucket (`s3`).
 */
export const shareTarget = z.enum(['s3', 'dir', 'command']);

/**
 * A share target.
 */
export type ShareTarget = z.infer<typeof shareTarget>;

/**
 * How many days a share link lives when the settings do not say.
 */
export const DEFAULT_EXPIRE_DAYS = 30;

// An http or https address; a plain pattern keeps the JSON Schema free of the `uri` format.
const webAddress = z.string().regex(/^https?:\/\/[^\s/]+/, 'must be an http or https address');

/**
 * The `share` key of the home settings. Each target reads its own fields, so one file can set up
 * more than one target and `--target` picks another than the default. Read only from the home
 * settings: it can name a command, a folder or a bucket.
 */
export const shareSettings = z.strictObject({
  target: shareTarget.optional().describe('The default target of mycs share push.'),
  url: webAddress
    .optional()
    .describe(
      'The public web address of the place the shares land; a link is <url>/<share id>/index.html.',
    ),
  path: z.string().min(1).optional().describe('dir: the folder that gets one folder per share.'),
  command: z
    .string()
    .min(1)
    .optional()
    .describe(
      'command: runs through the shell with MYCS_SHARE_DIR (the snapshot folder) and MYCS_SHARE_ID set; it uploads the folder to <url>/<share id>/.',
    ),
  prune_command: z
    .string()
    .min(1)
    .optional()
    .describe('command: removes one share; runs with MYCS_SHARE_ID set. Used by mycs share prune.'),
  endpoint: webAddress.optional().describe('s3: the endpoint, such as https://s3.example.com.'),
  region: z.string().min(1).optional().describe('s3: the region (default us-east-1).'),
  bucket: z.string().min(1).optional().describe('s3: the bucket.'),
  prefix: z.string().optional().describe('s3: the key prefix of the shares (default none).'),
  path_style: z
    .boolean()
    .optional()
    .describe('s3: address the bucket in the path (default true), not as a subdomain.'),
  private_terms: z
    .array(z.string().min(1))
    .optional()
    .describe(
      'Words that must never leave the machine; a push that holds one is refused and the last good copy stays.',
    ),
  expire_days: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      `Days a share link lives before mycs share prune removes it (default ${DEFAULT_EXPIRE_DAYS}).`,
    ),
});

/**
 * The `share` settings.
 */
export type ShareSettings = z.infer<typeof shareSettings>;
