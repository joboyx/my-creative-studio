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
 * How the adapters wait: the pause between two status polls, the longest a job may take, and
 * the longest one request may take, in milliseconds. The test bundle shortens the poll pause.
 */
export const PAID_TIMING = { pollMs: 2000, jobTimeoutMs: 15 * 60_000, requestMs: 180_000 };

/**
 * Where a request stands in a paid call: before the provider took the job (`accepted` false: a
 * failure costs nothing), or after (`accepted` true: a lost answer leaves the outcome unknown).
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
}

const HINT_RETRY = 'check the provider status and your account, then run the tool again';

// The network errors that happen before a request is sent.
const NOT_SENT = new Set(['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'ENETUNREACH']);

/**
 * Sends one request and returns the response with a 2xx status. A network failure, a timeout or
 * another status throws a PaidCallError whose message holds the status and the start of the
 * body, with every key replaced.
 */
export async function send(url: string, init: RequestInit, stage: CallStage): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(PAID_TIMING.requestMs) });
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
    throw new PaidCallError(
      redactText(`${stage.provider} request failed: ${reason}`),
      accepted
        ? `the job may still run and charge; check the ${stage.provider} dashboard before you run it again`
        : HINT_RETRY,
      accepted,
    );
  }
  if (response.ok) return response;
  const body = (await response.text().catch(() => '')).slice(0, 300).replaceAll('\n', ' ');
  throw new PaidCallError(
    redactText(`${stage.provider} answered ${response.status}: ${body}`),
    response.status === 401 || response.status === 403
      ? `the ${stage.provider} key was refused: check it (the key itself is never printed)`
      : HINT_RETRY,
    stage.accepted,
  );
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
 * from the URL when it names a media type, else `fallbackExt`.
 */
export async function download(
  url: string,
  outDir: string,
  fallbackExt: string,
  stage: CallStage,
  headers: Record<string, string> = {},
): Promise<string> {
  const response = await send(url, { headers }, stage);
  const file = join(outDir, `output.${mediaExt(url) ?? fallbackExt}`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  return file;
}

const MEDIA_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'mp4', 'mov', 'webm', 'mp3', 'wav']);

function mediaExt(url: string): string | undefined {
  const ext = extname(new URL(url).pathname).slice(1).toLowerCase();
  return MEDIA_EXTS.has(ext) ? ext : undefined;
}

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

/**
 * Returns an image file as a `data:` URI, the form both gateways take for an input image.
 */
export function dataUri(file: string): string {
  const mime = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
  return `data:${mime};base64,${readFileSync(file).toString('base64')}`;
}

/**
 * Waits the given milliseconds.
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Polls `check` until it returns a value, pausing `PAID_TIMING.pollMs` between tries. Throws a
 * PaidCallError (outcome unknown) when the job takes longer than `PAID_TIMING.jobTimeoutMs`.
 */
export async function poll<T>(check: () => Promise<T | undefined>, stage: CallStage): Promise<T> {
  const deadline = Date.now() + PAID_TIMING.jobTimeoutMs;
  for (;;) {
    const result = await check();
    if (result !== undefined) return result;
    if (Date.now() > deadline) {
      throw new PaidCallError(
        `${stage.provider} job did not finish in ${PAID_TIMING.jobTimeoutMs / 1000} s`,
        `the job may still run and charge; check the ${stage.provider} dashboard before you run it again`,
        true,
      );
    }
    await sleep(PAID_TIMING.pollMs);
  }
}
