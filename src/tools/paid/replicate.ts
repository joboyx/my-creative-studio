import { PaidCallError } from '../../core/tools/contract.js';
import type { Adapter } from './adapter.js';
import { PROVIDER_URLS, download, poll, sendJson } from './http.js';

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
export const replicateAdapter: Adapter = async ({ entry, fields, key, outDir, stage }) => {
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const created = await sendJson<Prediction>(
    `${PROVIDER_URLS.replicate}/v1/models/${entry.model}/predictions`,
    { method: 'POST', headers, body: JSON.stringify({ input: fields }) },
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
