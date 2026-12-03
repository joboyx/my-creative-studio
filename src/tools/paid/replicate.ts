import { estimateCost } from '../../core/schema/models.js';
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
export const replicateAdapter: Adapter = async ({ entry, fields, key, outDir, stage }) => {
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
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
      body: JSON.stringify(version === undefined ? { input: fields } : { version, input: fields }),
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
