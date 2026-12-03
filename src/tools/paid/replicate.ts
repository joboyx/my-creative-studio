import { readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { estimateCost } from '../../core/schema/models.js';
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
 * `{"input": fields}` (or `POST /v1/predictions` with the version of a model id
 * `<owner>/<name>:<version>`) and a Bearer token, then the prediction until it succeeds. The output is
 * the file URL (the first one of a list).
 *
 * What a prediction that ends with no output costs follows Replicate's billing docs
 * (https://replicate.com/docs/topics/billing#failed-and-canceled-runs, checked 2026-12-03):
 * "For all models, if a run fails, we don't charge you", so a failed prediction releases the
 * money, though it reports a `predict_time` in its metrics. A canceled one is billed: "For models
 * that charge based on time, we charge you for the time it ran up until that point", so a model
 * priced per second of run time settles its reported `predict_time`; for any other model "you may
 * still be charged" with no amount, so it settles at the reserved worst case. The studio never
 * cancels a prediction; one is canceled from the Replicate dashboard or API. (Private models and
 * deployments, which bill failed runs too, are not reachable through this adapter.)
 */
export const replicateAdapter: Adapter = async ({ entry, fields, files, key, outDir, stage }) => {
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const input = { ...fields };
  for (const [field, file] of Object.entries(files)) {
    input[field] = await inputFile(file, key, stage);
  }
  // A community model runs a pinned version (`owner/name:version`) through /v1/predictions; an
  // official model runs its latest through its own path.
  const [, version] = entry.model.split(':');
  const created = await sendJson<Prediction>(
    version === undefined
      ? `${PROVIDER_URLS.replicate}/v1/models/${entry.model}/predictions`
      : `${PROVIDER_URLS.replicate}/v1/predictions`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(version === undefined ? { input } : { version, input }),
    },
    stage,
  );
  stage.job = created.id;
  const url = created.urls?.get ?? `${PROVIDER_URLS.replicate}/v1/predictions/${created.id}`;
  let latest = created;
  const done = await poll(async () => {
    if (latest.status === 'succeeded') return latest;
    if (latest.status === 'failed') {
      throw new PaidCallError(
        `replicate prediction ${latest.id} failed: ${latest.error ?? 'no reason given'}`,
        'change the prompt or the inputs, then run the tool again',
        false,
        latest.id,
      );
    }
    if (latest.status === 'canceled') {
      const ran = latest.metrics?.['predict_time'];
      const billedUsd =
        entry.cost.per === 'run-second' && typeof ran === 'number' && ran >= 0
          ? estimateCost(entry, {}, { runSeconds: ran })
          : undefined;
      throw new PaidCallError(
        `replicate prediction ${latest.id} was canceled`,
        'run the tool again when the job should run',
        billedUsd === undefined,
        latest.id,
        billedUsd,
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
  // A model billed per second of output reports the seconds it billed in its metrics; a model
  // billed by run time reports the run time as predict_time.
  const billed =
    done.metrics?.['video_output_duration_seconds'] ??
    done.metrics?.['audio_output_duration_seconds'];
  const ran = done.metrics?.['predict_time'];
  return {
    file,
    ...(typeof fields['seed'] === 'number' ? { seed: fields['seed'] } : {}),
    usage: { prediction: done.id, ...(done.metrics ?? {}) },
    ...(typeof billed === 'number' && billed > 0 ? { billedSeconds: billed } : {}),
    ...(typeof ran === 'number' && ran > 0 ? { runSeconds: ran } : {}),
  };
};
