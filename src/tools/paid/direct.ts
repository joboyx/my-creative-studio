import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TokenUsage } from '../../core/schema/models.js';
import { PaidCallError } from '../../core/tools/contract.js';
import type { Adapter } from './adapter.js';
import { elevenlabsAudio } from './elevenlabs.js';
import { PROVIDER_URLS, send, sendJson } from './http.js';

/*
 * The direct adapters, for providers the gateways do not carry: OpenAI images, ElevenLabs speech
 * and Gemini images. Each is one request that answers with the file.
 */

const NO_FILE_HINT = 'run the tool again; if it repeats, check the provider dashboard';

/**
 * OpenAI images: `POST /v1/images/generations` with the model and the fields (prompt, size,
 * quality, n, output_format) and a Bearer key. The image is `data[0].b64_json`; `usage` (tokens)
 * goes to the record.
 */
export const openaiAdapter: Adapter = async ({ entry, fields, key, outDir, stage }) => {
  const body = await sendJson<{
    data?: { b64_json?: string }[];
    usage?: OpenAiUsage;
  }>(
    `${PROVIDER_URLS.openai}/v1/images/generations`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: entry.model, ...fields }),
    },
    stage,
  );
  const image = body.data?.[0]?.b64_json;
  if (image === undefined) {
    throw new PaidCallError('openai returned no image', NO_FILE_HINT, true);
  }
  const ext = typeof fields['output_format'] === 'string' ? fields['output_format'] : 'png';
  const file = join(outDir, `output.${ext}`);
  writeFileSync(file, Buffer.from(image, 'base64'));
  const tokens = body.usage === undefined ? undefined : openaiTokens(body.usage);
  return {
    file,
    ...(body.usage === undefined ? {} : { usage: { ...body.usage } }),
    ...(tokens === undefined ? {} : { tokens }),
  };
};

/*
 * The `usage` of an OpenAI image answer: input tokens (split into text and image tokens) and
 * output tokens.
 */
interface OpenAiUsage {
  input_tokens?: number;
  input_tokens_details?: { text_tokens?: number; image_tokens?: number };
  output_tokens?: number;
}

/*
 * The billed tokens of an OpenAI answer, or undefined when it does not give the output tokens.
 * Input tokens without a split count as text tokens.
 */
function openaiTokens(usage: OpenAiUsage): TokenUsage | undefined {
  if (typeof usage.output_tokens !== 'number') return undefined;
  const details = usage.input_tokens_details;
  const imageInput = details?.image_tokens ?? 0;
  const textInput = details?.text_tokens ?? (usage.input_tokens ?? 0) - imageInput;
  return { text_input: textInput, image_input: imageInput, image_output: usage.output_tokens };
}

/**
 * ElevenLabs speech: `POST /v1/text-to-speech/<voice_id>?output_format=mp3_44100_128` with the
 * text, the model id and the seed, and the `xi-api-key` header. The answer is the audio file.
 * Music, sound effects, voice design and dubbing go to their own endpoints (`elevenlabs.ts`).
 */
export const elevenlabsAdapter: Adapter = async (request) => {
  const { entry, fields, key, outDir, stage } = request;
  if (entry.capability !== 'speech.generate') return elevenlabsAudio(request);
  const { voice_id: voice, ...rest } = fields;
  if (typeof voice !== 'string') {
    throw new PaidCallError('elevenlabs needs a voice id (--voice)', 'pass --voice', false);
  }
  const response = await send(
    `${PROVIDER_URLS.elevenlabs}/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`,
    {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model_id: entry.model, ...rest }),
    },
    stage,
  );
  const file = join(outDir, 'output.mp3');
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  return {
    file,
    ...(typeof rest['seed'] === 'number' ? { seed: rest['seed'] } : {}),
  };
};

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
}

const IMAGE_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

/**
 * Gemini images: `POST /v1beta/models/<model>:generateContent` with the prompt as text, image
 * output only, and the aspect and resolution as `imageConfig`, and the `x-goog-api-key` header.
 * The image is the first `inlineData` part; `usageMetadata` goes to the record.
 */
export const googleAdapter: Adapter = async ({ entry, fields, key, outDir, stage }) => {
  const { prompt, aspect, resolution } = fields;
  const imageConfig = {
    ...(aspect === undefined ? {} : { aspectRatio: aspect }),
    ...(resolution === undefined ? {} : { imageSize: resolution }),
  };
  const body = await sendJson<{
    candidates?: { content?: { parts?: GeminiPart[] } }[];
    usageMetadata?: Record<string, unknown>;
  }>(
    `${PROVIDER_URLS.google}/v1beta/models/${entry.model}:generateContent`,
    {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ['IMAGE'], imageConfig },
      }),
    },
    stage,
  );
  const parts = body.candidates?.[0]?.content?.parts ?? [];
  const inline = parts.find((part) => part.inlineData?.data !== undefined)?.inlineData;
  if (inline?.data === undefined) {
    throw new PaidCallError('google returned no image', NO_FILE_HINT, true);
  }
  const ext = IMAGE_EXT[inline.mimeType ?? ''] ?? entry.output.ext;
  const file = join(outDir, `output.${ext}`);
  writeFileSync(file, Buffer.from(inline.data, 'base64'));
  return { file, ...(body.usageMetadata === undefined ? {} : { usage: body.usageMetadata }) };
};
