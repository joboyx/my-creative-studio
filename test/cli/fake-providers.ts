import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

/**
 * One request the fake server got: method, path with query, headers, parsed JSON body (undefined
 * for a body that is not JSON, such as an uploaded file) and the body size in bytes.
 */
export interface SeenRequest {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown> | undefined;
  bytes: number;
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
 * - `billedAudioSeconds`: the `audio_output_duration_seconds` a Replicate prediction reports.
 * - `replicateOutput`: the media file a succeeded Replicate prediction names (`video.mp4`).
 * - `dubStatus`: the final status of an ElevenLabs dubbing job.
 */
export interface FakeBehaviour {
  billedAudioSeconds?: number;
  replicateOutput: string;
  dubStatus: 'dubbed' | 'failed';
  submitStatus: number;
  falStatus: 'COMPLETED' | 'FAILED' | 'HANG';
  replicateStatus: 'succeeded' | 'failed' | 'canceled';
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
 * The fake talking head and its voice track: `seconds` long at `fps`, with a tone that sounds
 * while `talking(t)` is true, in bursts of uneven length like syllables (not periodic, so only
 * one offset lines them up).
 */
export const TALK = { seconds: 3, fps: 25 } as const;

/**
 * Whether the fake voice sounds at `t` seconds.
 */
export function talking(t: number): boolean {
  return Math.sin(2 * Math.PI * 1.3 * t) + Math.sin(2 * Math.PI * 2.9 * t) > 0.5;
}

// The same as `talking`, as an ffmpeg expression.
const TALKING_EXPR = 'gt(sin(2*PI*1.3*t)+sin(2*PI*2.9*t)\\,0.5)';

/**
 * Makes the media files the fakes serve, in `dir`: a 64x64 PNG, a 5 s 320x240 MP4, a 1 s audio
 * file (speech), a 30 s music bed, a 3 s sound effect, a 5 s MP4 with sound (foley), and for the
 * talking-head models a 3 s voice track (`voice.wav`) and a 3 s video with the same sound
 * (`talking.mp4`).
 */
export function makeFakeMedia(dir: string): void {
  const run = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
  const voice = `aevalsrc=sin(2*PI*220*t)*${TALKING_EXPR}:s=16000:d=${TALK.seconds}`;
  run('-f', 'lavfi', '-i', voice, join(dir, 'voice.wav'));
  run(
    '-f',
    'lavfi',
    '-i',
    `testsrc2=duration=${TALK.seconds}:size=320x240:rate=${TALK.fps}`,
    '-f',
    'lavfi',
    '-i',
    voice,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    // ALAC, lossless and with no encoder delay, keeps the sound on the same samples as voice.wav.
    '-c:a',
    'alac',
    '-shortest',
    join(dir, 'talking.mp4'),
  );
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
  run('-f', 'lavfi', '-i', 'sine=frequency=220:duration=30', join(dir, 'music.wav'));
  run('-f', 'lavfi', '-i', 'anoisesrc=duration=3:amplitude=0.2', join(dir, 'sfx.wav'));
  run(
    ...['-f', 'lavfi', '-i', 'testsrc2=duration=5:size=160x120:rate=16'],
    ...['-f', 'lavfi', '-i', 'anoisesrc=duration=5:amplitude=0.2'],
    ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest'],
    join(dir, 'foley.mp4'),
  );
}

/*
 * The fields of a multipart form body (a dubbing upload): each text field by name, and each file
 * field as its file name. Enough for the tests to see what was sent.
 */
function formFields(text: string): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const part of text.split(/\r\n--/)) {
    const name = /name="([^"]+)"/.exec(part)?.[1];
    if (name === undefined) continue;
    const file = /filename="([^"]*)"/.exec(part)?.[1];
    fields[name] = file ?? part.split('\r\n\r\n')[1]?.split('\r\n')[0] ?? '';
  }
  return fields;
}

const DEFAULTS: FakeBehaviour = {
  replicateOutput: 'video.mp4',
  dubStatus: 'dubbed',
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
  // The file the polled Replicate prediction returns: a talking head for the avatar and
  // lip-sync models, else the plain video.
  let replicateOutput = 'video.mp4';

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks);
    const path = req.url ?? '/';
    const type = req.headers['content-type'] ?? '';
    // An ElevenLabs form (a dubbing upload) is read as its fields; any other body that is not
    // JSON (an uploaded file) is not read.
    const form = type.startsWith('multipart/form-data') && path.startsWith('/elevenlabs/');
    seen.push({
      method: req.method ?? 'GET',
      path,
      headers: req.headers,
      body:
        raw.length === 0
          ? undefined
          : form
            ? formFields(raw.toString('utf8'))
            : type.startsWith('application/json')
              ? (JSON.parse(raw.toString('utf8')) as Record<string, unknown>)
              : undefined,
      bytes: raw.length,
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
    if (first && path.startsWith('/fal-storage/storage/upload/initiate')) {
      const name = String(seen.at(-1)?.body?.['file_name'] ?? 'input');
      json(200, {
        upload_url: `${base}/upload/${name}`,
        file_url: `https://files.example/uploaded/${name}`,
      });
      return;
    }
    if (req.method === 'PUT' && path.startsWith('/upload/')) {
      json(200, {});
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
      if (/avatar|lipsync|latentsync|fabric/.test(endpoint)) {
        json(200, { video: { url: `${base}/files/talking.mp4` } });
      } else if (endpoint.includes('video'))
        json(200, { video: { url: `${base}/files/video.mp4` } });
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
    if (first && path === '/replicate/v1/files') {
      json(201, { id: 'file_1', urls: { get: `${base}/replicate/v1/files/file_1` } });
      return;
    }
    if (
      first &&
      (path.startsWith('/replicate/v1/models/') || path === '/replicate/v1/predictions')
    ) {
      replicateOutput = /avatar|lipsync|fabric/.test(path)
        ? 'talking.mp4'
        : behaviour.replicateOutput;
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
        output:
          behaviour.replicateStatus === 'succeeded' ? `${base}/files/${replicateOutput}` : null,
        error: behaviour.replicateStatus === 'failed' ? 'the fake prediction failed' : null,
        metrics: {
          predict_time: 41.2,
          ...(behaviour.billedSeconds === undefined
            ? {}
            : { video_output_duration_seconds: behaviour.billedSeconds }),
          ...(behaviour.billedAudioSeconds === undefined
            ? {}
            : { audio_output_duration_seconds: behaviour.billedAudioSeconds }),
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
    if (first && path.startsWith('/elevenlabs/v1/music')) {
      file('music.wav', 'audio/mpeg');
      return;
    }
    if (first && path.startsWith('/elevenlabs/v1/sound-generation')) {
      file('sfx.wav', 'audio/mpeg');
      return;
    }
    if (first && path === '/elevenlabs/v1/text-to-voice/design') {
      const audio = readFileSync(join(mediaDir, 'speech.wav')).toString('base64');
      json(200, {
        previews: ['gen_1', 'gen_2', 'gen_3'].map((id) => ({
          audio_base_64: audio,
          generated_voice_id: id,
          media_type: 'audio/mpeg',
          duration_secs: 1,
        })),
        text: 'the preview text',
      });
      return;
    }
    if (first && path === '/elevenlabs/v1/text-to-voice') {
      json(200, { voice_id: 'voice_designed_1' });
      return;
    }
    if (first && path === '/elevenlabs/v1/dubbing') {
      json(200, { dubbing_id: 'dub_1', expected_duration_sec: 1 });
      return;
    }
    if (path === '/elevenlabs/v1/dubbing/dub_1') {
      json(200, {
        dubbing_id: 'dub_1',
        status: behaviour.dubStatus,
        error: behaviour.dubStatus === 'failed' ? 'the fake dub failed' : null,
      });
      return;
    }
    if (path.startsWith('/elevenlabs/v1/dubbing/dub_1/audio/')) {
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
