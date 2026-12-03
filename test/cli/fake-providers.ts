import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

/**
 * One request the fake server got: method, path with query, headers and parsed JSON body.
 */
export interface SeenRequest {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown> | undefined;
}

/**
 * What the fake providers do; a test changes it before a run.
 *
 * - `submitStatus`: the HTTP status of every first request (fal submit, Replicate create,
 *   OpenAI, ElevenLabs, Gemini); 200 by default.
 * - `falStatus`: what the fal status URL answers (`COMPLETED`, `FAILED`, or `HANG`: never ends).
 * - `replicateStatus`: the status of a polled Replicate prediction.
 * - `openaiImage`: the base64 image OpenAI returns (garbage makes the decodes check fail).
 * - `pollFailures`: how many status polls (fal or Replicate) answer `pollFailureStatus` first,
 *   as a gateway that has a bad moment does.
 * - `falResultBody`: raw text that the fal result URL answers instead of its JSON.
 * - `hangFiles`: output downloads never answer.
 * - `billedSeconds`: the `video_output_duration_seconds` a Replicate prediction reports.
 */
export interface FakeBehaviour {
  submitStatus: number;
  falStatus: 'COMPLETED' | 'FAILED' | 'HANG';
  replicateStatus: 'succeeded' | 'failed';
  openaiImage: string;
  pollFailures: number;
  pollFailureStatus: number;
  falResultBody?: string;
  hangFiles: boolean;
  billedSeconds?: number;
}

/**
 * A fake of the five provider APIs, answering in the shapes of the real ones (recorded from
 * their docs), with media made by ffmpeg. The test bundle points every provider URL at it
 * (`MYCS_TEST_PROVIDER_URL`).
 */
export interface FakeProviders {
  /**
   * The base URL, for `MYCS_TEST_PROVIDER_URL`.
   */
  url: string;
  /**
   * Every request, in order.
   */
  seen: SeenRequest[];
  /**
   * The behaviour of the next requests.
   */
  behaviour: FakeBehaviour;
  /**
   * Sets the default behaviour and forgets the requests.
   */
  reset(): void;
  /**
   * Stops the server.
   */
  close(): Promise<void>;
}

/**
 * Makes the media files the fakes serve, in `dir`: a 64x64 PNG, a 5 s 320x240 MP4 and a 1 s
 * audio file.
 */
export function makeFakeMedia(dir: string): void {
  const run = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
  run('-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', join(dir, 'image.png'));
  run(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=duration=5:size=320x240:rate=16',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    join(dir, 'video.mp4'),
  );
  run('-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', join(dir, 'speech.wav'));
}

const DEFAULTS: FakeBehaviour = {
  submitStatus: 200,
  falStatus: 'COMPLETED',
  replicateStatus: 'succeeded',
  openaiImage: '',
  pollFailures: 0,
  pollFailureStatus: 502,
  hangFiles: false,
};

/**
 * Starts the fake providers on a free local port, serving the media of `mediaDir`.
 */
export async function startFakeProviders(mediaDir: string): Promise<FakeProviders> {
  const png = readFileSync(join(mediaDir, 'image.png'));
  const seen: SeenRequest[] = [];
  const state = { behaviour: { ...DEFAULTS, openaiImage: png.toString('base64') } };
  let base = '';

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    const path = req.url ?? '/';
    seen.push({
      method: req.method ?? 'GET',
      path,
      headers: req.headers,
      body: text === '' ? undefined : (JSON.parse(text) as Record<string, unknown>),
    });
    const { behaviour } = state;
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    const file = (name: string, type: string) => {
      res.writeHead(200, { 'content-type': type });
      res.end(readFileSync(join(mediaDir, name)));
    };
    const first = req.method === 'POST';
    if (first && behaviour.submitStatus === 401) {
      // As OpenAI answers a wrong key: its start and end around asterisks.
      const key = (req.headers.authorization ?? '').replace(/^\S+ /, '');
      json(401, {
        error: {
          message: `Incorrect API key provided: ${key.slice(0, 8)}${'*'.repeat(20)}${key.slice(-4)}.`,
          code: 'invalid_api_key',
        },
      });
      return;
    }
    if (first && behaviour.submitStatus !== 200) {
      json(behaviour.submitStatus, { error: 'provider error for the test' });
      return;
    }
    if (path.startsWith('/files/')) {
      // A hung download: the answer never comes (the client's timeout ends it).
      if (behaviour.hangFiles) return;
      const name = path.slice('/files/'.length);
      file(name, name.endsWith('.png') ? 'image/png' : 'application/octet-stream');
      return;
    }
    const isPoll = path.startsWith('/fal/status/') || path === '/replicate/v1/predictions/pred_1';
    if (isPoll && behaviour.pollFailures > 0) {
      behaviour.pollFailures -= 1;
      json(behaviour.pollFailureStatus, { error: 'the gateway had a bad moment' });
      return;
    }
    if (path.startsWith('/fal/result/') && behaviour.falResultBody !== undefined) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(behaviour.falResultBody);
      return;
    }
    if (path.startsWith('/fal/status/')) {
      if (behaviour.falStatus === 'HANG') {
        json(200, { status: 'IN_PROGRESS' });
        return;
      }
      json(200, { status: behaviour.falStatus, error: 'the fake job failed' });
      return;
    }
    if (path.startsWith('/fal/result/')) {
      const endpoint = decodeURIComponent(path.slice('/fal/result/'.length));
      if (endpoint.includes('video')) json(200, { video: { url: `${base}/files/video.mp4` } });
      else if (endpoint.includes('kokoro'))
        json(200, { audio: { url: `${base}/files/speech.wav` } });
      else json(200, { images: [{ url: `${base}/files/image.png` }], seed: 7 });
      return;
    }
    if (first && path.startsWith('/fal/')) {
      const endpoint = encodeURIComponent(path.slice('/fal/'.length));
      json(200, {
        request_id: 'req_1',
        status_url: `${base}/fal/status/${endpoint}`,
        response_url: `${base}/fal/result/${endpoint}`,
      });
      return;
    }
    if (first && path.startsWith('/replicate/v1/models/')) {
      json(201, {
        id: 'pred_1',
        status: 'starting',
        urls: { get: `${base}/replicate/v1/predictions/pred_1` },
      });
      return;
    }
    if (path === '/replicate/v1/predictions/pred_1') {
      json(200, {
        id: 'pred_1',
        status: behaviour.replicateStatus,
        output: behaviour.replicateStatus === 'succeeded' ? `${base}/files/video.mp4` : null,
        error: behaviour.replicateStatus === 'failed' ? 'the fake prediction failed' : null,
        metrics: {
          predict_time: 41.2,
          ...(behaviour.billedSeconds === undefined
            ? {}
            : { video_output_duration_seconds: behaviour.billedSeconds }),
        },
      });
      return;
    }
    if (first && path === '/openai/v1/images/generations') {
      json(200, {
        data: [{ b64_json: behaviour.openaiImage }],
        usage: { input_tokens: 12, output_tokens: 196, total_tokens: 208 },
      });
      return;
    }
    if (first && path.startsWith('/elevenlabs/v1/text-to-speech/')) {
      file('speech.wav', 'audio/mpeg');
      return;
    }
    if (first && path.startsWith('/google/v1beta/models/')) {
      json(200, {
        candidates: [
          {
            content: {
              parts: [{ inlineData: { mimeType: 'image/png', data: png.toString('base64') } }],
            },
          },
        ],
        usageMetadata: { candidatesTokenCount: 1120 },
      });
      return;
    }
    json(404, { error: `no fake for ${req.method} ${path}` });
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      res.writeHead(500);
      res.end(String(error));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: base,
    seen,
    get behaviour() {
      return state.behaviour;
    },
    set behaviour(value) {
      state.behaviour = value;
    },
    reset() {
      seen.length = 0;
      state.behaviour = { ...DEFAULTS, openaiImage: png.toString('base64') };
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
