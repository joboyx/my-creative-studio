import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { PaidCallError, ToolFailure } from '../../core/tools/contract.js';
import type { Adapter } from './adapter.js';
import {
  type CallStage,
  PROVIDER_URLS,
  dataUri,
  download,
  mimeOf,
  poll,
  sendJson,
} from './http.js';

/**
 * The largest input file sent inline as a data URI, in bytes: Replicate recommends data URIs
 * only under 1 MB. A larger file goes through the Files API.
 */
export const REPLICATE_INLINE_MAX_BYTES = 1024 * 1024;

/**
 * The largest file the Files API takes, in bytes (100 MB, Replicate's limit for an uploaded
 * input file).
 */
export const REPLICATE_UPLOAD_MAX_BYTES = 100 * 1024 * 1024;

/**
 * An input file as Replicate takes it: inline as a data URI up to `REPLICATE_INLINE_MAX_BYTES`,
 * else uploaded with `POST /v1/files` (multipart, the file in `content`, as Replicate's own
 * client sends it) and given as the file's `urls.get`. The upload starts no job and costs
 * nothing, so it runs under its own stage: a failure here releases the call.
 */
async function inputFile(file: string, key: string, stage: CallStage): Promise<string> {
  const size = statSync(file).size;
  if (size <= REPLICATE_INLINE_MAX_BYTES) return dataUri(file);
  if (size > REPLICATE_UPLOAD_MAX_BYTES) {
    throw new ToolFailure(
      `${basename(file)} is ${Math.round(size / 1e6)} MB; Replicate takes at most 100 MB`,
      'cut or compress the input first (mycs run video.cut, or a lower bit rate)',
    );
  }
  const own: CallStage = { provider: stage.provider, accepted: false };
  try {
    const form = new FormData();
    const blob = new Blob([readFileSync(file)], { type: mimeOf(file) });
    form.append('content', blob, basename(file));
    const uploaded = await sendJson<{ urls?: { get?: string } }>(
      `${PROVIDER_URLS.replicate}/v1/files`,
      { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form },
      own,
    );
    const url = uploaded.urls?.get;
    if (url === undefined) throw new Error('the answer has no urls.get');
    return url;
  } catch (error) {
    // No job runs yet, whatever the upload answered: the call is released, never settled.
    throw new PaidCallError(
      `the upload of ${basename(file)} to Replicate failed: ${(error as Error).message}`,
      error instanceof ToolFailure ? error.hint : 'run the tool again',
      false,
    );
  }
}

interface Prediction {
  id: string;
  status: 'starting' | 'processing' | 'succeeded' | 'failed' | 'canceled';
  output?: string | string[] | null;
  error?: string | null;
  metrics?: Record<string, unknown>;
  urls?: { get?: string };
}

/**
 * The Replicate gateway: `POST /v1/models/<owner>/<name>/predictions` with
 * `{"input": fields}` and a Bearer token, then the prediction until it succeeds. The output is
 * the file URL (the first one of a list). A failed or canceled prediction releases the money.
 */
export const replicateAdapter: Adapter = async ({ entry, fields, files, key, outDir, stage }) => {
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const input = { ...fields };
  for (const [field, file] of Object.entries(files)) {
    input[field] = await inputFile(file, key, stage);
  }
  const created = await sendJson<Prediction>(
    `${PROVIDER_URLS.replicate}/v1/models/${entry.model}/predictions`,
    { method: 'POST', headers, body: JSON.stringify({ input }) },
    stage,
  );
  stage.job = created.id;
  const url = created.urls?.get ?? `${PROVIDER_URLS.replicate}/v1/predictions/${created.id}`;
  let latest = created;
  const done = await poll(async () => {
    if (latest.status === 'succeeded') return latest;
    if (latest.status === 'failed' || latest.status === 'canceled') {
      throw new PaidCallError(
        `replicate prediction ${latest.id} ${latest.status}: ${latest.error ?? 'no reason given'}`,
        'change the prompt or the inputs, then run the tool again',
        false,
        latest.id,
      );
    }
    latest = await sendJson<Prediction>(url, { headers }, stage);
    return latest.status === 'succeeded' ? latest : undefined;
  }, stage);
  const output = Array.isArray(done.output) ? done.output[0] : done.output;
  if (typeof output !== 'string') {
    throw new PaidCallError(
      `replicate prediction ${done.id} returned no file`,
      'check the prediction on the Replicate dashboard',
      true,
      done.id,
    );
  }
  const file = await download(output, outDir, entry.output.ext, stage);
  // A video model billed per second reports the seconds it billed in its metrics.
  const billed = done.metrics?.['video_output_duration_seconds'];
  return {
    file,
    ...(typeof fields['seed'] === 'number' ? { seed: fields['seed'] } : {}),
    usage: { prediction: done.id, ...(done.metrics ?? {}) },
    ...(typeof billed === 'number' && billed > 0 ? { billedSeconds: billed } : {}),
  };
};
