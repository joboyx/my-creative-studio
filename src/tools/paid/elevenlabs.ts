import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { PaidCallError } from '../../core/tools/contract.js';
import type { Adapter, AdapterRequest, AdapterResult } from './adapter.js';
import { PROVIDER_URLS, download, poll, send, sendJson } from './http.js';

/**
 * The output format the music and sound effect endpoints are asked for.
 */
const OUTPUT_FORMAT = 'mp3_44100_128';

/**
 * The ElevenLabs audio endpoints other than speech, by the capability of the model entry: music
 * (`POST /v1/music`), sound effects (`POST /v1/sound-generation`), voice design
 * (`POST /v1/text-to-voice/design`, then `POST /v1/text-to-voice` to save it) and dubbing
 * (`POST /v1/dubbing` as a form upload, the job until it is dubbed, then its audio).
 */
export const elevenlabsAudio: Adapter = async (request) => {
  switch (request.entry.capability) {
    case 'music.generate':
      return generateFile(request, '/v1/music');
    case 'sfx.generate':
      return generateFile(request, '/v1/sound-generation');
    case 'speech.design':
      return designVoice(request);
    case 'speech.dub':
      return dub(request);
    default:
      throw new PaidCallError(
        `elevenlabs has no ${request.entry.capability} endpoint`,
        'pick a model of another provider',
        false,
      );
  }
};

/*
 * One JSON request whose answer is the audio file (music, a sound effect).
 */
async function generateFile(
  { entry, fields, key, outDir, stage }: AdapterRequest,
  path: string,
): Promise<AdapterResult> {
  const response = await send(
    `${PROVIDER_URLS.elevenlabs}${path}?output_format=${OUTPUT_FORMAT}`,
    {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model_id: entry.model, ...fields }),
    },
    stage,
  );
  const file = join(outDir, 'output.mp3');
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  return { file, ...(typeof fields['seed'] === 'number' ? { seed: fields['seed'] } : {}) };
}

interface DesignAnswer {
  previews?: { audio_base_64?: string; generated_voice_id?: string; media_type?: string }[];
  text?: string;
}

/*
 * Voice design: the description and the preview text make three previews; the first is saved as
 * a voice of the account (its `voice_id` goes to the record, to pass to `speech.generate
 * --voice`) and its preview is the output file. The other previews' ids go to the record too.
 */
async function designVoice({
  entry,
  fields,
  key,
  outDir,
  stage,
}: AdapterRequest): Promise<AdapterResult> {
  const headers = { 'xi-api-key': key, 'Content-Type': 'application/json' };
  const designed = await sendJson<DesignAnswer>(
    `${PROVIDER_URLS.elevenlabs}/v1/text-to-voice/design`,
    { method: 'POST', headers, body: JSON.stringify({ model_id: entry.model, ...fields }) },
    stage,
  );
  const first = designed.previews?.[0];
  if (first?.audio_base_64 === undefined || first.generated_voice_id === undefined) {
    throw new PaidCallError(
      'elevenlabs voice design returned no preview',
      'change the voice description, then run the tool again',
      true,
    );
  }
  stage.job = first.generated_voice_id;
  const file = join(outDir, 'output.mp3');
  writeFileSync(file, Buffer.from(first.audio_base_64, 'base64'));
  const description = String(fields['voice_description'] ?? '');
  const saved = await sendJson<{ voice_id?: string }>(
    `${PROVIDER_URLS.elevenlabs}/v1/text-to-voice`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        voice_name: description.slice(0, 40) || 'designed voice',
        voice_description: description,
        generated_voice_id: first.generated_voice_id,
      }),
    },
    stage,
  );
  return {
    file,
    settings: {
      ...(saved.voice_id === undefined ? {} : { voice_id: saved.voice_id }),
      generated_voice_ids: (designed.previews ?? []).flatMap((preview) =>
        preview.generated_voice_id === undefined ? [] : [preview.generated_voice_id],
      ),
    },
  };
}

interface DubJob {
  dubbing_id?: string;
  status?: string;
  error?: string | null;
}

/*
 * Dubbing: the source goes up as a form file with the target language, then the job is polled
 * until it is `dubbed` and the audio of that language is downloaded. A job that ends in another
 * final state may have been billed, so it settles.
 */
async function dub({ fields, files, key, outDir, stage }: AdapterRequest): Promise<AdapterResult> {
  const source = files['file'];
  const language = fields['target_lang'];
  if (source === undefined || typeof language !== 'string') {
    throw new PaidCallError('elevenlabs dubbing needs --source and --language', 'pass both', false);
  }
  const form = new FormData();
  form.append('file', new Blob([readFileSync(source)]), basename(source));
  for (const [name, value] of Object.entries(fields)) form.append(name, String(value));
  const headers = { 'xi-api-key': key };
  const created = await sendJson<DubJob>(
    `${PROVIDER_URLS.elevenlabs}/v1/dubbing`,
    { method: 'POST', headers, body: form },
    stage,
  );
  const id = created.dubbing_id;
  if (id === undefined) {
    throw new PaidCallError(
      'elevenlabs dubbing returned no job id',
      'check the ElevenLabs dashboard',
      true,
    );
  }
  stage.job = id;
  await poll(async () => {
    const job = await sendJson<DubJob>(
      `${PROVIDER_URLS.elevenlabs}/v1/dubbing/${id}`,
      { headers },
      stage,
    );
    if (job.status === 'dubbed') return job;
    if (job.status === 'failed') {
      throw new PaidCallError(
        `elevenlabs dubbing ${id} failed: ${job.error ?? 'no reason given'}`,
        'check the source has clear speech, then run the tool again',
        true,
        id,
      );
    }
    return undefined;
  }, stage);
  const file = await download(
    `${PROVIDER_URLS.elevenlabs}/v1/dubbing/${id}/audio/${encodeURIComponent(language)}`,
    outDir,
    'mp3',
    stage,
    headers,
  );
  return { file, usage: { dubbing_id: id } };
}
