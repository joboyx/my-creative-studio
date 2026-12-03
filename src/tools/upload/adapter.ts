import type { UploadPlatform } from '../../core/rules/upload.js';

/**
 * The contract of the upload adapters of the upload add-on (`mycs upload`), one per platform.
 * Each one posts a delivered file through the platform's own API with the user's token, which
 * the key lookup finds in the environment or through `keys_command`; the studio stores no token
 * and runs no sign-in of its own.
 *
 * @module
 */

/**
 * The base URL of each platform's API. The test bundle points them at a local fake server; the
 * CLI users run never changes them.
 */
export const UPLOAD_URLS: Record<UploadPlatform, string> = {
  youtube: 'https://www.googleapis.com',
};

/**
 * The longest one upload request may take, in milliseconds (a long master on a slow line).
 */
export const UPLOAD_TIMING = { requestMs: 60 * 60_000 };

/**
 * The privacy a post starts with. `private` is the default: the user makes it public on the
 * platform, or asks for `public` in their go.
 */
export const UPLOAD_PRIVACY = ['private', 'unlisted', 'public'] as const;

/**
 * The privacy of a post.
 */
export type UploadPrivacy = (typeof UPLOAD_PRIVACY)[number];

/**
 * One upload for an adapter.
 */
export interface UploadRequest {
  /**
   * The delivered file.
   */
  file: string;
  /**
   * Its content type, such as `video/mp4`.
   */
  contentType: string;
  /**
   * The title of the post.
   */
  title: string;
  /**
   * The description of the post.
   */
  description: string;
  /**
   * The privacy it starts with.
   */
  privacy: UploadPrivacy;
  /**
   * True when generative AI made part of it (from the rights of the asset), for the platform's
   * disclosure field.
   */
  aiMade: boolean;
  /**
   * The user's access token.
   */
  token: string;
}

/**
 * What the platform answered: its id for the post and the address where it can be seen.
 */
export interface UploadResult {
  id: string;
  url: string;
}

/**
 * The platform refused the token (HTTP 401 or 403): the user renews it or grants the scope.
 */
export class UploadAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadAuthError';
  }
}

/**
 * An adapter for one platform.
 */
export interface UploadAdapter {
  /**
   * The platform id, as `--to` and the settings name it.
   */
  platform: UploadPlatform;
  /**
   * The platform name a person reads.
   */
  label: string;
  /**
   * The environment variable (or `keys_command` name) of the user's access token.
   */
  tokenEnv: string;
  /**
   * What the token must allow, for the hint when it is missing or refused.
   */
  tokenHelp: string;
  /**
   * Posts the file; throws an UploadAuthError when the platform refuses the token, and a
   * ToolFailure for any other failure.
   */
  upload(request: UploadRequest): Promise<UploadResult>;
}
