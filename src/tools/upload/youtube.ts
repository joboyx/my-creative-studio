import { openAsBlob } from 'node:fs';
import { redactText } from '../../core/secrets.js';
import { ToolFailure } from '../../core/tools/contract.js';
import {
  UPLOAD_TIMING,
  UPLOAD_URLS,
  UploadAuthError,
  type UploadAdapter,
  type UploadRequest,
} from './adapter.js';

/**
 * The YouTube adapter of the upload add-on: a resumable upload through the YouTube Data API v3
 * (`videos.insert` with `uploadType=resumable`). The first request sends the post's details and
 * gets an upload address; the second sends the file there and gets the video resource back.
 * The token is an OAuth 2.0 access token of the user's own Google project with the
 * `https://www.googleapis.com/auth/youtube.upload` scope.
 *
 * @module
 */

/**
 * The environment variable (or `keys_command` name) of the access token.
 */
export const YOUTUBE_TOKEN_ENV = 'YOUTUBE_ACCESS_TOKEN';

/**
 * The YouTube category of a post when none is given: People & Blogs.
 */
const DEFAULT_CATEGORY = '22';

async function failure(response: Response, step: string): Promise<Error> {
  const body = (await response.text().catch(() => '')).slice(0, 300).replaceAll('\n', ' ');
  const message = redactText(`YouTube answered ${response.status} to ${step}: ${body}`);
  if (response.status === 401 || response.status === 403) return new UploadAuthError(message);
  return new ToolFailure(
    message,
    response.status === 429 || response.status >= 500
      ? 'YouTube is busy or over quota: try again later (the post was not made)'
      : 'check the title, description and file against the YouTube upload limits',
  );
}

async function send(url: string, init: RequestInit, step: string): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(UPLOAD_TIMING.requestMs) });
  } catch (error) {
    const cause = ((error as Error).cause as NodeJS.ErrnoException | undefined)?.code;
    throw new ToolFailure(
      redactText(`the request to ${step} failed: ${cause ?? (error as Error).message}`),
      step === 'send the file'
        ? 'the upload may have reached YouTube: look in YouTube Studio before the user asks for it again'
        : 'check the network, then ask again',
    );
  }
}

/**
 * Posts one file to YouTube.
 */
async function upload(request: UploadRequest): Promise<{ id: string; url: string }> {
  const file = await openAsBlob(request.file, { type: request.contentType });
  const start = await send(
    `${UPLOAD_URLS.youtube}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${request.token}`,
        'content-type': 'application/json; charset=UTF-8',
        'x-upload-content-length': String(file.size),
        'x-upload-content-type': request.contentType,
      },
      body: JSON.stringify({
        snippet: {
          title: request.title,
          description: request.description,
          categoryId: DEFAULT_CATEGORY,
        },
        status: {
          privacyStatus: request.privacy,
          selfDeclaredMadeForKids: false,
          containsSyntheticMedia: request.aiMade,
        },
      }),
    },
    'start the upload',
  );
  if (!start.ok) throw await failure(start, 'the start of the upload');
  const location = start.headers.get('location');
  if (location === null) {
    throw new ToolFailure(
      'YouTube gave no upload address',
      'try again later; the post was not made',
    );
  }
  const sent = await send(
    location,
    {
      method: 'PUT',
      headers: { authorization: `Bearer ${request.token}`, 'content-type': request.contentType },
      body: file,
    },
    'send the file',
  );
  if (!sent.ok) throw await failure(sent, 'the file');
  const video = (await sent.json()) as { id?: unknown };
  if (typeof video.id !== 'string' || video.id === '') {
    throw new ToolFailure(
      'YouTube took the file but gave no video id',
      'look in YouTube Studio for the post before the user asks for it again',
    );
  }
  return { id: video.id, url: `https://www.youtube.com/watch?v=${video.id}` };
}

/**
 * The YouTube adapter.
 */
export const youtube: UploadAdapter = {
  platform: 'youtube',
  label: 'YouTube',
  tokenEnv: YOUTUBE_TOKEN_ENV,
  tokenHelp:
    'an OAuth 2.0 access token of your own Google project with the youtube.upload scope; it lives about an hour, so keys_command can print a fresh one',
  upload,
};
