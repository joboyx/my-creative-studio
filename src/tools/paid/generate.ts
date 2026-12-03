import { loadModels, promiseCapability } from '../../core/models.js';
import { PROVIDER_KEY_ENV, providerKeys } from '../../core/provider-keys.js';
import {
  MODEL_INPUTS,
  type ModelEntry,
  type ModelInputName,
  type ModelSettings,
  type PaidCapability,
  type Provider,
  estimateCost,
} from '../../core/schema/models.js';
import {
  type ToolCheckResult,
  ToolFailure,
  type ToolQuote,
  type ToolQuoteInput,
  type ToolRun,
  type ToolRunInput,
} from '../../core/tools/contract.js';
import { type MediaInfo, probeMedia, runMedia } from '../ffmpeg.js';
import { round3 } from '../measure.js';
import type { Adapter } from './adapter.js';
import { elevenlabsAdapter, googleAdapter, openaiAdapter } from './direct.js';
import { falAdapter } from './fal.js';
import { dataUri } from './http.js';
import { replicateAdapter } from './replicate.js';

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
    if (name === 'image') return input.assets['image']?.record.id;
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

/**
 * Makes the quote step of a paid tool: the model, the resolved inputs, the key check and the
 * worst-case cost to reserve. It sends nothing.
 */
export function paidQuote(capability: PaidCapability): ToolQuote {
  return (input: ToolQuoteInput) => {
    const entry = pickModel(capability, input);
    const settings = resolveSettings(entry, input);
    keyFor(entry.provider, input);
    return {
      provider: entry.provider,
      model: entry.model,
      modelId: entry.id,
      capability,
      usd: estimateCost(entry, settings, { worstCase: true }),
      promiseCapability: promiseCapability(loadModels(input.home), input.promise),
      settings: { ...settings, model: entry.id },
    };
  };
}

/**
 * Makes the run step of a paid tool: builds the provider request from the resolved inputs, calls
 * the adapter, measures the file, and returns it with its checks, how it was made, and its cost
 * (the provider's reported cost, else the cost model on what was made).
 */
export function paidRun(capability: PaidCapability): ToolRun {
  return async (input) => {
    const entry = pickModel(capability, input);
    const settings = resolveSettings(entry, input);
    const fields: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(settings)) {
      const spec = entry.inputs[name as ModelInputName];
      const field = spec?.param ?? name;
      const image = input.assets['image'];
      if (name === 'image') {
        if (image === undefined || image.record.type !== 'image') {
          throw new ToolFailure('--image must be an image asset', 'pass the id of an image asset');
        }
        fields[field] = dataUri(image.file);
      } else {
        fields[field] = value;
      }
    }
    Object.assign(fields, entry.fixed);
    const made = await ADAPTERS[entry.provider]({
      entry,
      fields,
      key: keyFor(entry.provider, input),
      outDir: input.outDir,
    });
    const info = await probeMedia(made.file).catch(() => undefined);
    const decoded = await decodesFirst(made.file, capability !== 'speech.generate');
    const checks = measure(capability, entry, settings, decoded ? info : undefined);
    const cost =
      made.providerUsd !== undefined
        ? { usd: made.providerUsd, basis: 'provider' as const }
        : {
            usd: estimateCost(
              entry,
              settings,
              info !== undefined && entry.cost.per === 'second'
                ? { measuredSeconds: round3(info.duration_s) }
                : {},
            ),
            basis: 'cost_model' as const,
          };
    const prompt = settings.prompt ?? settings.text;
    const seed = made.seed ?? (typeof settings.seed === 'number' ? settings.seed : undefined);
    return {
      file: made.file,
      checks,
      made: {
        provider: entry.provider,
        model: entry.model,
        ...(prompt === undefined ? {} : { prompt: String(prompt) }),
        ...(seed === undefined ? {} : { seed }),
      },
      settings: {
        model: entry.id,
        ...(made.usage === undefined ? {} : { provider_usage: made.usage }),
      },
      cost,
    };
  };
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
 * The measured checks of a made file: it decodes as the media the capability makes, and a video
 * or speech file has a length (for video, within DURATION_TOLERANCE_S of the asked length).
 */
function measure(
  capability: PaidCapability,
  entry: ModelEntry,
  settings: ModelSettings,
  info: MediaInfo | undefined,
): ToolCheckResult[] {
  const wantsVideo = capability !== 'speech.generate';
  const stream = wantsVideo ? info?.video : info?.audio;
  const decodes: ToolCheckResult = {
    name: 'decodes',
    verdict: stream === undefined ? 'fail' : 'pass',
    ...(info?.video === undefined ? {} : { value: `${info.video.width}x${info.video.height}` }),
    evidence:
      stream === undefined
        ? `ffmpeg decoded no ${wantsVideo ? 'picture' : 'audio'} from the file`
        : `ffmpeg decoded the first ${wantsVideo ? 'picture' : 'second of audio'}`,
  };
  if (capability === 'image.generate') return [decodes];
  const seconds = info === undefined ? undefined : round3(info.duration_s);
  const asked =
    entry.cost.per === 'second'
      ? (entry.cost.fixed_s ?? Number(settings.seconds))
      : Number(settings.seconds);
  if (seconds === undefined || !Number.isFinite(seconds)) {
    return [decodes, { name: 'duration', verdict: 'fail', evidence: 'no length in the file' }];
  }
  if (capability === 'speech.generate' || !Number.isFinite(asked)) {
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
      threshold: `${asked} ± ${DURATION_TOLERANCE_S}`,
      verdict: Math.abs(seconds - asked) <= DURATION_TOLERANCE_S ? 'pass' : 'fail',
    },
  ];
}
