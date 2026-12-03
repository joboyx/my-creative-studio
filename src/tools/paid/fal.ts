// Adapted from OpenMontage tools/fal_media.py (AGPL-3.0): the fal queue flow (submit, poll the
// status URL, read the response URL) and the rule that a lost answer after submission leaves the
// outcome unknown. Modified: TypeScript, the studio's request fields, PaidCallError.
import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { PaidCallError, ToolFailure } from '../../core/tools/contract.js';
import type { Adapter } from './adapter.js';
import {
  type CallStage,
  PROVIDER_URLS,
  STORAGE_URLS,
  download,
  mimeOf,
  poll,
  send,
  sendJson,
} from './http.js';

/**
 * The largest input file the fal adapter uploads in one request, in bytes. fal's own clients
 * switch to a multipart upload above about 90 MB, which this adapter does not do.
 */
export const FAL_UPLOAD_MAX_BYTES = 90 * 1024 * 1024;

/**
 * Uploads an input file to fal's file storage and returns its URL: `POST
 * storage/upload/initiate` with the name and the media type gives an upload URL and the file
 * URL, then a `PUT` of the bytes to the upload URL (as fal's own JavaScript client does). The
 * upload starts no job and costs nothing, so it runs under its own stage: a failure here still
 * releases the call.
 */
async function upload(file: string, key: string, stage: CallStage): Promise<string> {
  const size = statSync(file).size;
  if (size > FAL_UPLOAD_MAX_BYTES) {
    throw new ToolFailure(
      `${basename(file)} is ${Math.round(size / 1e6)} MB; the fal adapter uploads at most ${FAL_UPLOAD_MAX_BYTES / 1024 / 1024} MB`,
      'cut or compress the input first (mycs run video.cut, or a lower bit rate)',
    );
  }
  const own: CallStage = { provider: stage.provider, accepted: false };
  const type = mimeOf(file);
  try {
    const target = await sendJson<{ upload_url: string; file_url: string }>(
      `${STORAGE_URLS.fal}/storage/upload/initiate?storage_type=fal-cdn-v3`,
      {
        method: 'POST',
        headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ content_type: type, file_name: basename(file) }),
      },
      own,
    );
    await send(
      target.upload_url,
      { method: 'PUT', headers: { 'Content-Type': type }, body: readFileSync(file) },
      own,
    );
    return target.file_url;
  } catch (error) {
    // No job runs yet, whatever the upload answered: the call is released, never settled.
    const hint = error instanceof ToolFailure ? error.hint : 'run the tool again';
    throw new PaidCallError(
      `the upload of ${basename(file)} to fal failed: ${(error as Error).message}`,
      hint,
      false,
    );
  }
}

interface Submitted {
  request_id: string;
  status_url: string;
  response_url: string;
}

interface FalFile {
  url: string;
}

interface FalResult {
  images?: FalFile[];
  video?: FalFile;
  audio?: FalFile;
  seed?: number;
}

/**
 * The fal gateway: `POST <queue>/<endpoint>` with `Authorization: Key <key>`, then the status URL
 * until `COMPLETED`, then the response URL. The output is the first image, the video or the
 * audio of the result.
 */
export const falAdapter: Adapter = async ({ entry, fields, files, key, outDir, stage }) => {
  const headers = { Authorization: `Key ${key}`, 'Content-Type': 'application/json' };
  const body = { ...fields };
  for (const [field, file] of Object.entries(files)) body[field] = await upload(file, key, stage);
  const job = await sendJson<Submitted>(
    `${PROVIDER_URLS.fal}/${entry.model}`,
    { method: 'POST', headers, body: JSON.stringify(body) },
    stage,
  );
  stage.job = job.request_id;
  await poll(async () => {
    const status = await sendJson<{ status: string; error?: string }>(
      job.status_url,
      { headers },
      stage,
    );
    if (status.status === 'COMPLETED') return true;
    if (status.status === 'FAILED' || status.status === 'ERROR') {
      throw new PaidCallError(
        `fal job ${job.request_id} failed: ${status.error ?? status.status}`,
        'change the prompt or the inputs, then run the tool again',
        false,
        job.request_id,
      );
    }
    return undefined;
  }, stage);
  const result = await poll(() => sendJson<FalResult>(job.response_url, { headers }, stage), stage);
  const media = result.images?.[0] ?? result.video ?? result.audio;
  if (media === undefined) {
    throw new PaidCallError(
      `fal job ${job.request_id} returned no media`,
      'check the job on the fal dashboard',
      true,
      job.request_id,
    );
  }
  const file = await download(media.url, outDir, entry.output.ext, stage);
  return {
    file,
    ...(typeof result.seed === 'number' ? { seed: result.seed } : {}),
    usage: { request_id: job.request_id },
  };
};
