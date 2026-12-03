// Adapted from OpenMontage tools/fal_media.py (AGPL-3.0): the fal queue flow (submit, poll the
// status URL, read the response URL) and the rule that a lost answer after submission leaves the
// outcome unknown. Modified: TypeScript, the studio's request fields, PaidCallError.
import { PaidCallError } from '../../core/tools/contract.js';
import type { Adapter } from './adapter.js';
import { type CallStage, PROVIDER_URLS, download, poll, sendJson } from './http.js';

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
export const falAdapter: Adapter = async ({ entry, fields, key, outDir }) => {
  const headers = { Authorization: `Key ${key}`, 'Content-Type': 'application/json' };
  const stage: CallStage = { provider: 'fal', accepted: false };
  const job = await sendJson<Submitted>(
    `${PROVIDER_URLS.fal}/${entry.model}`,
    { method: 'POST', headers, body: JSON.stringify(fields) },
    stage,
  );
  stage.accepted = true;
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
      );
    }
    return undefined;
  }, stage);
  const result = await sendJson<FalResult>(job.response_url, { headers }, stage);
  const media = result.images?.[0] ?? result.video ?? result.audio;
  if (media === undefined) {
    throw new PaidCallError(
      `fal job ${job.request_id} returned no media`,
      'check the job on the fal dashboard',
      true,
    );
  }
  const file = await download(media.url, outDir, entry.output.ext, stage);
  return {
    file,
    ...(typeof result.seed === 'number' ? { seed: result.seed } : {}),
    usage: { request_id: job.request_id },
  };
};
