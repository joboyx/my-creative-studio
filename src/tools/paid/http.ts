import { readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { redactText } from '../../core/secrets.js';
import type { Provider } from '../../core/schema/models.js';
import { PaidCallError } from '../../core/tools/contract.js';

/**
 * The base URL of each provider's API. The test bundle points them at a local fake server; the
 * CLI users run never changes them.
 */
export const PROVIDER_URLS: Record<Provider, string> = {
  fal: 'https://queue.fal.run',
  replicate: 'https://api.replicate.com',
  openai: 'https://api.openai.com',
  elevenlabs: 'https://api.elevenlabs.io',
  google: 'https://generativelanguage.googleapis.com',
};

/**
 * The base URL of the file storage API of a provider that takes input files as URLs: fal's REST
 * API, whose `storage/upload/initiate` gives an upload URL and the file URL to send. The test
 * bundle points it at the fake server.
 */
export const STORAGE_URLS = {
  fal: 'https://rest.fal.ai',
};

/**
 * How the adapters wait, in milliseconds: the pause between two status polls (it grows after a
 * failed poll, up to `maxPollMs`), the longest a job may take, the longest one API request may
 * take, and the longest one output download may take. The test bundle shortens them.
 */
export const PAID_TIMING = {
  pollMs: 2000,
  maxPollMs: 30_000,
  jobTimeoutMs: 15 * 60_000,
  requestMs: 180_000,
  downloadMs: 600_000,
};

/**
 * Where a request stands in a paid call: before the provider took the job (`accepted` false: a
 * failure costs nothing), or after (`accepted` true: a lost answer leaves the outcome unknown).
 * `send` sets `accepted` on the first 2xx answer; an adapter sets `job` to the provider's request
 * or prediction id as soon as it has one, so a failure later can name the job to recover.
 */
export interface CallStage {
  /**
   * The provider, named in errors.
   */
  provider: Provider;
  /**
   * True once the provider took the job.
   */
  accepted: boolean;
  /**
   * The provider's id of the job (fal request id, Replicate prediction id), once known.
   */
  job?: string;
}

/**
 * A failure that can pass if the same read is sent again: a network failure, a timeout, a 429 or
 * a 5xx answer. Only reads of a job that already runs (`poll`) send again; a submit never does,
 * since a second submit would start and bill a second job.
 */
export class TransientCallError extends PaidCallError {}

const HINT_RETRY = 'check the provider status and your account, then run the tool again';

// The network errors that happen before a request is sent.
const NOT_SENT = new Set(['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'ENETUNREACH']);

/**
 * Sends one request and returns the response with a 2xx status, which marks the job accepted. A
 * network failure, a timeout or another status throws a PaidCallError whose message holds the
 * status and the start of the body, with every key replaced; a network failure, a 429 or a 5xx
 * throws a TransientCallError. `timeoutMs` bounds the request and the read of its body.
 */
export async function send(
  url: string,
  init: RequestInit,
  stage: CallStage,
  timeoutMs: number = PAID_TIMING.requestMs,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    /*
     * A request that never reached the provider (no such host, connection refused) cannot have
     * started a job. Any other failure (a timeout, a reset) may have: the provider can have
     * taken the request and lost only the answer, so its outcome is unknown.
     */
    const code = ((error as Error).cause as NodeJS.ErrnoException | undefined)?.code;
    const unsent = code !== undefined && NOT_SENT.has(code);
    const accepted = stage.accepted || !unsent;
    const reason = code === undefined ? (error as Error).message : code;
    throw new TransientCallError(
      redactText(`${stage.provider} request failed: ${reason}`),
      accepted ? acceptedHint(stage) : HINT_RETRY,
      accepted,
      stage.job,
    );
  }
  if (response.ok) {
    stage.accepted = true;
    return response;
  }
  const body = (await response.text().catch(() => '')).slice(0, 300).replaceAll('\n', ' ');
  const message = redactText(`${stage.provider} answered ${response.status}: ${body}`);
  if (response.status === 429 || response.status >= 500) {
    throw new TransientCallError(message, HINT_RETRY, stage.accepted, stage.job);
  }
  throw new PaidCallError(
    message,
    response.status === 401 || response.status === 403
      ? `the ${stage.provider} key was refused: check it (the key itself is never printed)`
      : HINT_RETRY,
    stage.accepted,
    stage.job,
  );
}

/**
 * The hint of a failure after the provider took the job: it may still run and bill.
 */
export function acceptedHint(stage: CallStage): string {
  const job = stage.job === undefined ? '' : ` (job ${stage.job})`;
  return `the job${job} may still run and charge; check the ${stage.provider} dashboard before you run it again`;
}

/**
 * Sends one request and parses its JSON body.
 */
export async function sendJson<T>(url: string, init: RequestInit, stage: CallStage): Promise<T> {
  const response = await send(url, init, stage);
  return (await response.json()) as T;
}

/**
 * Downloads a file the provider made into `outDir` and returns its path. The extension comes
 * from the URL when it names a media type, else `fallbackExt`. Each try has its own timeout
 * (`PAID_TIMING.downloadMs`, longer than an API request, since a video can be large), and a
 * transient failure is tried again like a poll.
 */
export async function download(
  url: string,
  outDir: string,
  fallbackExt: string,
  stage: CallStage,
  headers: Record<string, string> = {},
): Promise<string> {
  const file = join(outDir, `output.${mediaExt(url) ?? fallbackExt}`);
  return poll(async () => {
    const response = await send(url, { headers }, stage, PAID_TIMING.downloadMs);
    let bytes: Buffer;
    try {
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      // The body stopped or timed out half way: the same read can pass.
      throw new TransientCallError(
        redactText(`${stage.provider} download failed: ${(error as Error).message}`),
        acceptedHint(stage),
        true,
        stage.job,
      );
    }
    writeFileSync(file, bytes);
    return file;
  }, stage);
}

const MEDIA_EXTS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'mp4',
  'mov',
  'webm',
  'mp3',
  'wav',
  'flac',
  'm4a',
  'ogg',
]);

function mediaExt(url: string): string | undefined {
  const ext = extname(new URL(url).pathname).slice(1).toLowerCase();
  return MEDIA_EXTS.has(ext) ? ext : undefined;
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
};

/**
 * Returns the media type of an input file from its extension.
 */
export function mimeOf(file: string): string {
  return MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Returns a media file as a `data:` URI, the form both gateways take for an input image or clip.
 */
export function dataUri(file: string): string {
  return `data:${mimeOf(file)};base64,${readFileSync(file).toString('base64')}`;
}

/**
 * Waits the given milliseconds.
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Polls `check` until it returns a value, pausing `PAID_TIMING.pollMs` between tries. A
 * TransientCallError (a lost connection, a 429, a 5xx) does not end the wait: the next try comes
 * after a pause that doubles with each failure in a row, up to `PAID_TIMING.maxPollMs`. Throws a
 * PaidCallError (outcome unknown, with the job id) when the job takes longer than
 * `PAID_TIMING.jobTimeoutMs`; any other error from `check` ends the wait at once.
 */
export async function poll<T>(check: () => Promise<T | undefined>, stage: CallStage): Promise<T> {
  const deadline = Date.now() + PAID_TIMING.jobTimeoutMs;
  let failures = 0;
  let lastFailure = '';
  for (;;) {
    try {
      const result = await check();
      if (result !== undefined) return result;
      failures = 0;
    } catch (error) {
      if (!(error instanceof TransientCallError)) throw error;
      failures += 1;
      lastFailure = `; the last try failed: ${error.message}`;
    }
    if (Date.now() > deadline) {
      const job = stage.job === undefined ? '' : ` ${stage.job}`;
      throw new PaidCallError(
        `${stage.provider} job${job} did not finish in ${PAID_TIMING.jobTimeoutMs / 1000} s${lastFailure}`,
        acceptedHint(stage),
        true,
        stage.job,
      );
    }
    await sleep(Math.min(PAID_TIMING.pollMs * 2 ** failures, PAID_TIMING.maxPollMs));
  }
}
