import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { loadModels, promiseCapability } from '../../core/models.js';
import { PROVIDER_KEY_ENV, providerKeys } from '../../core/provider-keys.js';
import {
  ASSET_INPUTS,
  AUDIO_CAPABILITIES,
  type AssetInputName,
  MODEL_INPUTS,
  type ModelEntry,
  type ModelInputName,
  type ModelSettings,
  type PaidCapability,
  type Provider,
  estimateCost,
} from '../../core/schema/models.js';
import { redactText } from '../../core/secrets.js';
import {
  PaidCallError,
  type ToolCheckResult,
  ToolFailure,
  type ToolQuote,
  type ToolQuoteInput,
  type ToolRun,
  type ToolRunInput,
} from '../../core/tools/contract.js';
import { type MediaInfo, probeMedia, runMedia } from '../ffmpeg.js';
import { round3 } from '../measure.js';
import type { Adapter, AdapterResult } from './adapter.js';
import { elevenlabsAdapter, googleAdapter, openaiAdapter } from './direct.js';
import { falAdapter } from './fal.js';
import { type CallStage, acceptedHint, dataUri } from './http.js';
import { replicateAdapter } from './replicate.js';
import { type FaceRunner, talkingChecks, uvFaceRunner } from './talking.js';

/**
 * The adapter of each provider.
 */
export const ADAPTERS: Record<Provider, Adapter> = {
  fal: falAdapter,
  replicate: replicateAdapter,
  openai: openaiAdapter,
  elevenlabs: elevenlabsAdapter,
  google: googleAdapter,
};

/**
 * How far the length of a made video may be from the asked length before its `duration` check
 * fails, in seconds.
 */
export const DURATION_TOLERANCE_S = 1;

type Base = Omit<ToolRunInput, 'outDir' | 'paid'>;

/**
 * Returns the model the run names with `--model` for a capability, or throws a ToolFailure that
 * lists the models of that capability.
 */
function pickModel(capability: PaidCapability, input: Base): ModelEntry {
  const models = loadModels(input.home).filter((entry) => entry.capability === capability);
  const id = input.values['model'];
  const entry = models.find((model) => model.id === id);
  if (entry !== undefined) return entry;
  throw new ToolFailure(
    `no ${capability} model "${String(id)}"`,
    `pick one of: ${models.map((model) => model.id).join(', ')} (mycs models --json shows inputs and prices)`,
  );
}

/**
 * Resolves the inputs of one call: each input the model takes, from the run or its default,
 * checked against the model's values and range. An input the model does not take is an error.
 */
function resolveSettings(entry: ModelEntry, input: Base): ModelSettings {
  const settings: ModelSettings = {};
  const given = (name: ModelInputName): string | number | undefined => {
    if (isAssetInput(name)) return input.assets[name]?.record.id;
    const value = input.values[name];
    return typeof value === 'boolean' ? undefined : value;
  };
  for (const name of MODEL_INPUTS) {
    const spec = entry.inputs[name];
    const value = given(name);
    if (spec === undefined) {
      if (value !== undefined) {
        throw new ToolFailure(
          `${entry.id} takes no --${name}`,
          `leave it out; ${entry.id} takes: ${Object.keys(entry.inputs).join(', ')}`,
        );
      }
      continue;
    }
    const resolved = value ?? spec.default;
    if (resolved === undefined) {
      if (spec.required === true) {
        throw new ToolFailure(`${entry.id} needs --${name}`, `pass --${name}`);
      }
      continue;
    }
    if (spec.values !== undefined && !spec.values.map(String).includes(String(resolved))) {
      throw new ToolFailure(
        `${entry.id} takes no --${name} ${resolved}`,
        `use one of: ${spec.values.join(', ')}`,
      );
    }
    const number = Number(resolved);
    if (
      (spec.min !== undefined && number < spec.min) ||
      (spec.max !== undefined && number > spec.max)
    ) {
      throw new ToolFailure(
        `${entry.id}: --${name} ${resolved} is out of range`,
        `use ${spec.min ?? '…'} to ${spec.max ?? '…'}`,
      );
    }
    settings[name] = resolved;
  }
  const text = settings.prompt ?? settings.text;
  const max = entry.limits?.max_chars;
  if (max !== undefined && text !== undefined && [...String(text)].length > max) {
    throw new ToolFailure(`${entry.id} takes at most ${max} characters`, 'shorten the text');
  }
  return settings;
}

/**
 * Returns the provider key, or throws a ToolFailure that names the variable to set. The key
 * itself never appears in a message.
 */
function keyFor(provider: Provider, input: Base): string {
  const key = providerKeys([provider], {
    env: process.env,
    keysCommand: input.settings.keys_command,
    home: input.home,
  })[provider];
  if (key !== null) return key;
  throw new ToolFailure(
    `no key for ${provider}`,
    `set ${PROVIDER_KEY_ENV[provider]} in the environment, or keys_command in the home settings.json`,
  );
}

function isAssetInput(name: string): name is AssetInputName {
  return (ASSET_INPUTS as readonly string[]).includes(name);
}

/**
 * The length in seconds of a media file, read with ffprobe; undefined when it has none. The quote
 * step runs before the call and cannot wait, so this reads synchronously.
 */
function mediaSeconds(file: string): number | undefined {
  const probe = spawnSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
    { encoding: 'utf8' },
  );
  const seconds = Number((probe.stdout ?? '').trim());
  return probe.status === 0 && Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

/**
 * The length of the input media a cost is priced on: for a model whose output runs as long as an
 * input (`cost.length_of`), the longest of those inputs; for a model priced per minute of its
 * input (`input-minute`, a dub), the `source` input. Empty for any other cost model.
 */
function inputLength(entry: ModelEntry, input: Base): { inputSeconds?: number } {
  const names: readonly AssetInputName[] =
    entry.cost.per === 'input-minute'
      ? ['source']
      : entry.cost.per === 'second'
        ? (entry.cost.length_of ?? [])
        : [];
  if (names.length === 0) return {};
  const lengths = names.map((name) => {
    const asset = input.assets[name];
    if (asset === undefined) throw new ToolFailure(`${entry.id} needs --${name}`, `pass --${name}`);
    const seconds = mediaSeconds(asset.file);
    if (seconds === undefined) {
      throw new ToolFailure(
        `ffprobe could not read the length of ${asset.record.id}`,
        `pass an asset ffmpeg can read as --${name}; mycs doctor checks ffprobe`,
      );
    }
    return seconds;
  });
  return { inputSeconds: Math.max(...lengths) };
}

/**
 * The pixel count of the input image, for a model priced per input megapixel (read with ffprobe;
 * the quote step runs before the call and cannot wait). Empty for any other cost model.
 */
function inputPixels(entry: ModelEntry, input: Base): { inputPixels?: number } {
  if (entry.cost.per !== 'input-megapixel') return {};
  const image = input.assets['image'];
  if (image === undefined) throw new ToolFailure(`${entry.id} needs --image`, 'pass --image');
  const probe = spawnSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height',
      '-of',
      'csv=p=0',
      image.file,
    ],
    { encoding: 'utf8' },
  );
  const [width, height] = (probe.stdout ?? '').trim().split(',').map(Number);
  if (probe.status !== 0 || !(Number(width) > 0) || !(Number(height) > 0)) {
    throw new ToolFailure(
      `ffprobe could not read the size of ${image.record.id}`,
      'pass an image asset ffmpeg can read; mycs doctor checks ffprobe',
    );
  }
  return { inputPixels: Number(width) * Number(height) };
}

/**
 * Makes the quote step of a paid tool: the model, the resolved inputs, the key check and the
 * worst-case cost to reserve. It sends nothing.
 */
export function paidQuote(capability: PaidCapability): ToolQuote {
  return (input: ToolQuoteInput) => {
    const entry = pickModel(capability, input);
    const settings = resolveSettings(entry, input);
    for (const name of ASSET_INPUTS) if (settings[name] !== undefined) assetFile(input, name);
    keyFor(entry.provider, input);
    return {
      provider: entry.provider,
      model: entry.model,
      modelId: entry.id,
      capability,
      usd: estimateCost(entry, settings, {
        worstCase: true,
        ...inputLength(entry, input),
        ...inputPixels(entry, input),
      }),
      promiseCapability: promiseCapability(loadModels(input.home), input.promise),
      settings: { ...settings, model: entry.id },
    };
  };
}

/**
 * Makes the run step of a paid tool: builds the provider request from the resolved inputs, calls
 * the adapter, measures the file, and returns it with its checks, how it was made, and its cost
 * (the provider's reported cost; else its billed units, tokens or seconds, at the list price;
 * else the cost model on what was made).
 *
 * Once the provider took the job, every failure (a lost answer, a body that does not parse, a
 * full disk) is thrown as an accepted PaidCallError with the job id: the provider can bill it, so
 * the runtime settles it rather than releasing it.
 */
export function paidRun(capability: PaidCapability, options: PaidRunOptions = {}): ToolRun {
  return async (input) => {
    const entry = pickModel(capability, input);
    const stage: CallStage = { provider: entry.provider, accepted: false };
    try {
      return await runPaid(capability, entry, input, stage, options);
    } catch (error) {
      throw acceptedFailure(error, stage);
    }
  };
}

/*
 * The error to throw for a paid call that failed: a PaidCallError keeps what it says (a provider
 * that reported the job failed released it), with the job id added; any other error after the
 * provider took the job becomes an accepted PaidCallError; an error before that stays as it is.
 */
function acceptedFailure(error: unknown, stage: CallStage): unknown {
  if (error instanceof PaidCallError) {
    if (error.job !== undefined || stage.job === undefined) return error;
    return new PaidCallError(error.message, error.hint, error.accepted, stage.job);
  }
  if (!stage.accepted) return error;
  const job = stage.job === undefined ? '' : ` job ${stage.job}`;
  const reason = error instanceof Error ? error.message : String(error);
  return new PaidCallError(
    redactText(`${stage.provider}${job} failed after it took the job: ${reason}`),
    acceptedHint(stage),
    true,
    stage.job,
  );
}

/**
 * What a paid run step can be given besides its capability: the face helper of the talking-head
 * checks (the test bundle passes a fake one; the default starts OpenCV through uv).
 */
export interface PaidRunOptions {
  /**
   * The face helper for `avatar.generate` and `video.lipsync`.
   */
  face?: FaceRunner;
}

async function runPaid(
  capability: PaidCapability,
  entry: ModelEntry,
  input: Parameters<ToolRun>[0],
  stage: CallStage,
  options: PaidRunOptions,
): ReturnType<ToolRun> {
  {
    const settings = resolveSettings(entry, input);
    const fields: Record<string, unknown> = {};
    const files: Record<string, string> = {};
    for (const [name, value] of Object.entries(settings)) {
      const spec = entry.inputs[name as ModelInputName];
      const field = spec?.param ?? name;
      if (name === 'image' || name === 'mask') {
        fields[field] = dataUri(assetFile(input, name).file);
      } else if (name === 'audio' || name === 'video' || name === 'source') {
        files[field] = assetFile(input, name).file;
      } else {
        fields[field] =
          spec?.scale !== undefined && typeof value === 'number' ? value * spec.scale : value;
      }
    }
    if (
      Object.keys(files).length > 0 &&
      entry.provider !== 'fal' &&
      entry.provider !== 'replicate' &&
      entry.provider !== 'elevenlabs'
    ) {
      throw new ToolFailure(
        `${entry.id}: the ${entry.provider} adapter sends no audio or video input`,
        'use a fal, Replicate or ElevenLabs model for this capability',
      );
    }
    Object.assign(fields, entry.fixed);
    const length = inputLength(entry, input);
    const made = await ADAPTERS[entry.provider]({
      entry,
      fields,
      files,
      key: keyFor(entry.provider, input),
      outDir: input.outDir,
      stage,
    });
    const audio = AUDIO_CAPABILITIES.has(capability);
    const file = audio ? await soundOnly(made.file, input.outDir) : made.file;
    const info = await probeMedia(file).catch(() => undefined);
    const decoded = await decodesFirst(file, !audio);
    const inputSize = { ...length, ...inputPixels(entry, input) };
    const checks = TALKING.has(capability)
      ? [
          decodesCheck(capability, decoded ? info : undefined),
          ...(await talkingChecks({
            file,
            info: decoded ? info : undefined,
            audioSeconds: input.assets['audio'] && mediaSeconds(input.assets['audio'].file),
            outDir: input.outDir,
            runner: options.face ?? uvFaceRunner,
          })),
        ]
      : measure(
          capability,
          expectedSeconds(capability, entry, settings, inputSize),
          decoded ? info : undefined,
        );
    const prompt = settings.prompt ?? settings.text;
    const seed = made.seed ?? (typeof settings.seed === 'number' ? settings.seed : undefined);
    return {
      file,
      checks,
      made: {
        provider: entry.provider,
        model: entry.model,
        ...(prompt === undefined ? {} : { prompt: String(prompt) }),
        ...(seed === undefined ? {} : { seed }),
      },
      settings: {
        model: entry.id,
        ...outputShape(entry, info),
        ...(made.settings ?? {}),
        ...(made.usage === undefined ? {} : { provider_usage: made.usage }),
      },
      cost: madeCost(entry, settings, made, info, inputSize),
    };
  }
}

/*
 * The sound of a made file for a capability that makes audio: a model that answers with a video
 * (sound for a clip, a dub of a video) has its first audio stream copied out to a WAV, so the
 * asset is audio. Any other file is returned as it is.
 */
async function soundOnly(file: string, outDir: string): Promise<string> {
  const info = await probeMedia(file).catch(() => undefined);
  if (info?.video === undefined || info.audio === undefined) return file;
  const sound = join(outDir, 'sound.wav');
  await runMedia('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    file,
    '-map',
    '0:a:0',
    '-c:a',
    'pcm_s16le',
    sound,
  ]);
  return sound;
}

/*
 * The length the made file should have, in seconds: the asked seconds (or the model's fixed
 * length), or for a dub the length of its source; undefined when nothing sets it (speech, a
 * sound effect whose length the model picks).
 */
function expectedSeconds(
  capability: PaidCapability,
  entry: ModelEntry,
  settings: ModelSettings,
  input: { inputSeconds?: number },
): number | undefined {
  if (capability === 'speech.dub') return input.inputSeconds;
  if (capability === 'speech.generate' || capability === 'speech.design') return undefined;
  const asked =
    entry.cost.per === 'second'
      ? (entry.cost.fixed_s ?? Number(settings.seconds))
      : Number(settings.seconds);
  return Number.isFinite(asked) ? asked : undefined;
}

/*
 * The capabilities whose output is a person speaking, measured by the talking-head checks.
 */
const TALKING: ReadonlySet<PaidCapability> = new Set(['avatar.generate', 'video.lipsync']);

/*
 * The asset given for an asset input, checked against the media the input takes: an image for
 * `image` and `mask`, a video for `video`, an audio file or a video with a sound track for
 * `audio`, and an audio or video file for `source` (a dub).
 */
function assetFile(input: Base, name: AssetInputName): { file: string } {
  const asset = input.assets[name];
  const takes: Record<AssetInputName, { types: string[]; kind: string }> = {
    image: { types: ['image'], kind: 'an image asset' },
    mask: { types: ['image'], kind: 'an image asset' },
    audio: { types: ['audio', 'video'], kind: 'an audio asset' },
    video: { types: ['video'], kind: 'a video asset' },
    source: { types: ['audio', 'video'], kind: 'an audio or video asset' },
  };
  const { types, kind } = takes[name];
  if (asset === undefined || !types.includes(asset.record.type)) {
    throw new ToolFailure(`--${name} must be ${kind}`, `pass the id of ${kind}`);
  }
  return asset;
}

/*
 * The cost of a made call: the provider's own cost when it reports one; else its billed units
 * (tokens, seconds of output, or seconds of run time) at the list price; else the cost model on
 * the measured file (or on the measured input: its minutes, or its megapixels).
 */
function madeCost(
  entry: ModelEntry,
  settings: ModelSettings,
  made: AdapterResult,
  info: MediaInfo | undefined,
  inputs: { inputSeconds?: number; inputPixels?: number },
): { usd: number; basis: 'provider' | 'cost_model' } {
  if (made.providerUsd !== undefined) return { usd: made.providerUsd, basis: 'provider' };
  if (entry.cost.per === 'run-second') {
    return made.runSeconds === undefined
      ? { usd: estimateCost(entry, settings, { worstCase: true }), basis: 'cost_model' }
      : { usd: estimateCost(entry, settings, { runSeconds: made.runSeconds }), basis: 'provider' };
  }
  if (entry.cost.per === 'input-minute') {
    return { usd: estimateCost(entry, settings, inputs), basis: 'cost_model' };
  }
  if (made.tokens !== undefined && entry.cost.per === 'image' && entry.cost.tokens !== undefined) {
    return { usd: estimateCost(entry, settings, { tokens: made.tokens }), basis: 'provider' };
  }
  if (entry.cost.per === 'second') {
    if (made.billedSeconds !== undefined) {
      const usd = estimateCost(entry, settings, { measuredSeconds: made.billedSeconds });
      return { usd, basis: 'provider' };
    }
    if (info !== undefined && Number.isFinite(info.duration_s)) {
      const usd = estimateCost(entry, settings, { measuredSeconds: round3(info.duration_s) });
      return { usd, basis: 'cost_model' };
    }
  }
  return { usd: estimateCost(entry, settings, inputs), basis: 'cost_model' };
}

/*
 * The size and aspect of the made picture, from the file: a model can ignore the sent aspect (an
 * image to video model takes the aspect of its image), so the record keeps what was made. The
 * aspect is the nearest of the model's aspect values, or the reduced ratio when it has none.
 */
function outputShape(
  entry: ModelEntry,
  info: MediaInfo | undefined,
): { output_size?: string; aspect?: string } {
  const video = info?.video;
  if (video === undefined || video.width <= 0 || video.height <= 0) return {};
  const ratio = video.width / video.height;
  const values = (entry.inputs.aspect?.values ?? [])
    .map(String)
    .filter((value) => /^\d+:\d+$/.test(value));
  const ratioOf = (value: string) => {
    const [w, h] = value.split(':').map(Number);
    return (w ?? 1) / (h ?? 1);
  };
  const nearest = values.reduce<string | undefined>(
    (best, value) =>
      best === undefined ||
      Math.abs(Math.log(ratioOf(value) / ratio)) < Math.abs(Math.log(ratioOf(best) / ratio))
        ? value
        : best,
    undefined,
  );
  const divisor = gcd(video.width, video.height);
  return {
    output_size: `${video.width}x${video.height}`,
    aspect: nearest ?? `${video.width / divisor}:${video.height / divisor}`,
  };
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/*
 * Whether ffmpeg decodes the first picture (or the first second of audio) of a file. ffprobe
 * alone reads only the header, so a broken file with an image name passes it.
 */
async function decodesFirst(file: string, picture: boolean): Promise<boolean> {
  const take = picture ? ['-map', '0:v:0', '-frames:v', '1'] : ['-map', '0:a:0', '-t', '1'];
  try {
    await runMedia('ffmpeg', ['-v', 'error', '-xerror', '-i', file, ...take, '-f', 'null', '-']);
    return true;
  } catch {
    // The file does not decode: the decodes check fails with its evidence.
    return false;
  }
}

/*
 * The `decodes` check: ffmpeg decoded a picture (or, for a capability that makes audio, audio)
 * from the made file.
 */
function decodesCheck(capability: PaidCapability, info: MediaInfo | undefined): ToolCheckResult {
  const wantsVideo = !AUDIO_CAPABILITIES.has(capability);
  const stream = wantsVideo ? info?.video : info?.audio;
  return {
    name: 'decodes',
    verdict: stream === undefined ? 'fail' : 'pass',
    ...(info?.video === undefined ? {} : { value: `${info.video.width}x${info.video.height}` }),
    evidence:
      stream === undefined
        ? `ffmpeg decoded no ${wantsVideo ? 'picture' : 'audio'} from the file`
        : `ffmpeg decoded the first ${wantsVideo ? 'picture' : 'second of audio'}`,
  };
}

/*
 * The measured checks of a made file: it decodes as the media the capability makes, and a video
 * or audio file has a length (within DURATION_TOLERANCE_S of the expected length when one is
 * set).
 */
function measure(
  capability: PaidCapability,
  asked: number | undefined,
  info: MediaInfo | undefined,
): ToolCheckResult[] {
  const decodes = decodesCheck(capability, info);
  if (capability === 'image.generate' || capability === 'image.edit') return [decodes];
  const seconds = info === undefined ? undefined : round3(info.duration_s);
  if (seconds === undefined || !Number.isFinite(seconds)) {
    return [decodes, { name: 'duration', verdict: 'fail', evidence: 'no length in the file' }];
  }
  if (asked === undefined) {
    return [
      decodes,
      {
        name: 'duration',
        metric: 's',
        value: seconds,
        threshold: '> 0',
        verdict: seconds > 0 ? 'pass' : 'fail',
      },
    ];
  }
  return [
    decodes,
    {
      name: 'duration',
      metric: 's',
      value: seconds,
      threshold: `${round3(asked)} ± ${DURATION_TOLERANCE_S}`,
      verdict: Math.abs(seconds - asked) <= DURATION_TOLERANCE_S ? 'pass' : 'fail',
    },
  ];
}
