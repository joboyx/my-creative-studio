import { createHash, createHmac } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { contentTypeOf } from '../content-type.js';
import type { Sink, SinkBody } from './sink.js';

/**
 * The environment variables an S3 target reads its keys from: the names every S3-compatible tool
 * uses. A key never comes from a settings file, and the studio never writes one.
 */
export const S3_KEY_VARS = ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'] as const;

/**
 * Where an S3 client sends its requests.
 */
export interface S3Options {
  /**
   * The endpoint, such as `https://s3.example.com` or `http://127.0.0.1:9000`.
   */
  endpoint: string;
  /**
   * The region (`us-east-1` when the store does not care).
   */
  region: string;
  /**
   * The bucket.
   */
  bucket: string;
  /**
   * Put the bucket in the path (`<endpoint>/<bucket>/<key>`), else in the host name.
   */
  pathStyle: boolean;
  /**
   * The access key id.
   */
  accessKeyId: string;
  /**
   * The secret access key.
   */
  secretAccessKey: string;
  /**
   * The session token of temporary keys.
   */
  sessionToken?: string;
}

/**
 * A request to the store failed. The message holds the status and the store's error code, never
 * a key.
 */
export class S3Error extends Error {
  /**
   * The HTTP status, or 0 when the store did not answer.
   */
  readonly status: number;

  /**
   * Makes the error.
   */
  constructor(status: number, message: string) {
    super(message);
    this.name = 'S3Error';
    this.status = status;
  }
}

const EMPTY_HASH = createHash('sha256').update('').digest('hex');

// RFC 3986 encoding, as SigV4 wants it: encodeURIComponent leaves !'()* as they are.
function encode(text: string): string {
  return encodeURIComponent(text).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function hmac(key: string | Buffer, text: string): Buffer {
  return createHmac('sha256', key).update(text, 'utf8').digest();
}

/**
 * Signs one request with AWS Signature Version 4 and returns its headers. Exported for the tests,
 * which check it against the published example of the S3 documentation.
 */
export function signRequest(
  options: Pick<S3Options, 'region' | 'accessKeyId' | 'secretAccessKey' | 'sessionToken'>,
  request: {
    method: string;
    url: URL;
    headers: Record<string, string>;
    payloadHash: string;
    now: Date;
  },
): Record<string, string> {
  const amzDate = request.now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    ...request.headers,
    host: request.url.host,
    'x-amz-content-sha256': request.payloadHash,
    'x-amz-date': amzDate,
    ...(options.sessionToken === undefined ? {} : { 'x-amz-security-token': options.sessionToken }),
  };
  const names = Object.keys(headers)
    .map((name) => name.toLowerCase())
    .sort();
  const lower = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value.trim()]),
  );
  const query = [...request.url.searchParams.entries()]
    .map(([key, value]) => `${encode(key)}=${encode(value)}`)
    .sort()
    .join('&');
  const canonical = [
    request.method,
    request.url.pathname,
    query,
    names.map((name) => `${name}:${lower[name]}\n`).join(''),
    names.join(';'),
    request.payloadHash,
  ].join('\n');
  const scope = `${day}/${options.region}/s3/aws4_request`;
  const toSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    createHash('sha256').update(canonical).digest('hex'),
  ].join('\n');
  const key = hmac(
    hmac(hmac(hmac(`AWS4${options.secretAccessKey}`, day), options.region), 's3'),
    'aws4_request',
  );
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${options.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  };
}

/**
 * A small S3 client: put, head, get and delete of one object, signed with SigV4. It speaks to
 * any S3-compatible store (AWS S3, Cloudflare R2, MinIO, Backblaze B2 and others).
 */
export class S3Client {
  /**
   * Makes a client.
   */
  constructor(private readonly options: S3Options) {}

  /**
   * The URL of an object key.
   */
  objectUrl(key: string): URL {
    const endpoint = new URL(this.options.endpoint);
    const path = key.split('/').map(encode).join('/');
    const base = endpoint.pathname.replace(/\/$/, '');
    if (this.options.pathStyle) {
      return new URL(
        `${endpoint.protocol}//${endpoint.host}${base}/${encode(this.options.bucket)}/${path}`,
      );
    }
    return new URL(`${endpoint.protocol}//${this.options.bucket}.${endpoint.host}${base}/${path}`);
  }

  /**
   * Uploads one object from a file or from bytes.
   */
  async put(key: string, body: SinkBody, headers: Record<string, string>): Promise<void> {
    const length = 'file' in body ? statSync(body.file).size : Buffer.byteLength(body.data);
    const status = await this.send(
      'PUT',
      key,
      { ...headers, 'content-length': String(length) },
      body,
    );
    if (status.code !== 200) throw this.failure('PUT', key, status);
  }

  /**
   * Tells whether an object exists.
   */
  async head(key: string): Promise<boolean> {
    const status = await this.send('HEAD', key, {});
    if (status.code === 200) return true;
    if (status.code === 404) return false;
    throw this.failure('HEAD', key, status);
  }

  /**
   * Deletes one object (a missing object counts as deleted).
   */
  async delete(key: string): Promise<void> {
    const status = await this.send('DELETE', key, {});
    if (status.code !== 204 && status.code !== 200 && status.code !== 404) {
      throw this.failure('DELETE', key, status);
    }
  }

  private failure(method: string, key: string, status: { code: number; body: string }): S3Error {
    const code = /<Code>([^<]+)<\/Code>/.exec(status.body)?.[1];
    return new S3Error(
      status.code,
      `${method} ${key} answered ${status.code}${code === undefined ? '' : ` ${code}`}`,
    );
  }

  private send(
    method: string,
    key: string,
    headers: Record<string, string>,
    body?: SinkBody,
  ): Promise<{ code: number; body: string }> {
    const url = this.objectUrl(key);
    const signed = signRequest(this.options, {
      method,
      url,
      headers,
      // The body streams, so its hash is not known up front; every S3-compatible store takes it.
      payloadHash: body === undefined ? EMPTY_HASH : 'UNSIGNED-PAYLOAD',
      now: new Date(),
    });
    const send = url.protocol === 'http:' ? httpRequest : httpsRequest;
    return new Promise((resolve, reject) => {
      const req = send(url, { method, headers: signed }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          if (text.length < 2000) text += chunk;
        });
        res.on('end', () => resolve({ code: res.statusCode ?? 0, body: text }));
      });
      req.on('error', (error) =>
        reject(new S3Error(0, `${method} ${key} failed: ${error.message}`)),
      );
      if (body === undefined) req.end();
      else if ('data' in body) req.end(body.data);
      else createReadStream(body.file).on('error', reject).pipe(req);
    });
  }
}

/**
 * A folder in a bucket as a sink: every file goes under `<prefix>/`. Page assets and media get a
 * long cache life; `index.html`, `run.json` and the frames are checked again on each load.
 */
export class S3Sink implements Sink {
  /**
   * Makes a sink over `prefix` (no slash at either end).
   */
  constructor(
    private readonly client: S3Client,
    private readonly prefix: string,
  ) {}

  /**
   * Always false: the share record lists what was uploaded, so no request is spent to ask.
   */
  has(): Promise<boolean> {
    return Promise.resolve(false);
  }

  /**
   * Uploads one file.
   */
  put(path: string, body: SinkBody, kind: 'immutable' | 'mutable'): Promise<void> {
    return this.client.put(`${this.prefix}/${path}`, body, {
      'content-type': contentTypeOf(path),
      'cache-control': kind === 'immutable' ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
  }
}
