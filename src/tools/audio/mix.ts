// The filter graph (per-track fades before the delay, one bus per role, amix with normalize=0) is
// adapted from OpenMontage tools/audio/audio_mixer.py (AGPL-3.0); modified: tracks levelled to
// one loudness first, looped beds, ducking as a gain envelope keyed by the measured speech of the
// voice bus (an exact depth in dB, where a sidechain compressor's depth follows the voice level),
// a two-pass loudness target, and the buses written out to measure the ducking depth.
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import {
  EDGE_FADE_MS,
  type MixSpec,
  type MixTrack,
  ROLE_GAIN_DB,
  mixSpec,
} from '../../core/schema/mix.js';
import { assetFile, findAsset } from '../../core/tools/assets.js';
import { type ToolRun, ToolFailure } from '../../core/tools/contract.js';
import { probeMedia, runMedia } from '../ffmpeg.js';
import { loudnessFilter, measureLoudness } from '../loudness.js';
import { round3 } from '../measure.js';
import {
  AUDIO_RATE,
  DURATION_TOLERANCE_S,
  LOUDNESS_TOLERANCE_LU,
  PEAK_MARGIN_DB,
} from './clean.js';
import {
  type DuckingDepth,
  NOTHING_TO_DUCK,
  VOICE_GATE_DB,
  duckingCheck,
  duckingDepth,
} from './compare.js';
import {
  type Join,
  type MuteDepth,
  type MuteRange,
  edgesCheck,
  joinSteps,
  muteDepths,
  muteExpression,
  mutesCheck,
} from './edges.js';
import {
  WINDOW_S,
  clippingCheck,
  deadAirCheck,
  decodeMono,
  durationMatchCheck,
  loudnessTargetCheck,
  measureAudio,
  truePeakCeilingCheck,
  windowLevels,
} from './levels.js';

/**
 * The loudness every track is levelled to before its gain, in LUFS: low enough that a few tracks
 * summed stay under full scale in the float mix.
 */
export const TRACK_LUFS = -23;

/**
 * A silent stretch of the mix that counts as dead air: under -50 dB for 2 s or more.
 */
const DEAD_AIR = { db: -50, minS: 2 };

/**
 * The sample rate the buses are written at to find speech and measure the ducking.
 */
const BUS_RATE = 16_000;

/**
 * The samples per audio frame of the ducked music: the envelope gain is set once per frame, so
 * short frames (about 3 ms) keep its ramps smooth.
 */
const DUCK_FRAME_SAMPLES = 128;

/**
 * One track with its asset file and what was measured on it.
 */
export interface PlacedTrack extends MixTrack {
  /**
   * The absolute path of the asset file.
   */
  file: string;
  /**
   * The length the track plays on the mix timeline, in seconds.
   */
  plays: number;
  /**
   * The length of the part of the asset it plays, before any loop.
   */
  segment: number;
  /**
   * The gain that levels it to `TRACK_LUFS` plus its own gain, in dB.
   */
  level: number;
  /**
   * The parts of the asset the track plays, in samples at `AUDIO_RATE`, and the fade at each of
   * their edges in samples: set when the track has segments or mutes, which are cut and muted at
   * sample precision.
   */
  cut?: { parts: CutPart[]; fade: number };
}

/**
 * One part of an asset that a cut track plays, in samples at `AUDIO_RATE`.
 */
export interface CutPart {
  /**
   * The first sample it plays.
   */
  start: number;
  /**
   * The sample after the last one it plays.
   */
  end: number;
}

/**
 * A stretch of speech on the mix timeline, in seconds.
 */
export interface SpeechRegion {
  /**
   * Where the speech starts.
   */
  start: number;
  /**
   * Where it ends.
   */
  end: number;
}

/**
 * Reads and checks a mix spec file. Throws a ToolFailure that names each problem.
 */
export function readMixSpec(file: string): MixSpec {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new ToolFailure(
      `cannot read the mix spec ${file}: ${error instanceof Error ? error.message : String(error)}`,
      'write the spec as a JSON file; schemas/mix.schema.json lists every field',
    );
  }
  const parsed = mixSpec.safeParse(raw);
  if (!parsed.success) {
    throw new ToolFailure(
      `the mix spec is not valid: ${z.prettifyError(parsed.error).replaceAll('\n', ' ')}`,
      'fix the spec; schemas/mix.schema.json lists every field',
    );
  }
  return parsed.data;
}

/**
 * The length of the mix: the spec's, else where the last voice or effect ends, else the longest
 * track.
 */
export function mixLength(
  spec: MixSpec,
  tracks: readonly { role: string; at: number; segment: number; loop: boolean }[],
): number {
  if (spec.length_s !== undefined) return spec.length_s;
  const ends = (list: typeof tracks) =>
    list.filter((track) => !track.loop).map((track) => track.at + track.segment);
  const leading = ends(tracks.filter((track) => track.role !== 'music'));
  const all = ends(tracks);
  const length = Math.max(0, ...(leading.length > 0 ? leading : all));
  if (length <= 0) {
    throw new ToolFailure(
      'the mix has no length: every track loops',
      'set length_s in the spec, or add a voice or effect track that does not loop',
    );
  }
  return length;
}

/**
 * The stretches of speech in the window levels of a voice bus: windows at or above
 * `VOICE_GATE_DB`, with pauses shorter than `bridgeS` (between words, inside a sentence) bridged,
 * so the music does not pump between words.
 */
export function speechRegions(levels: readonly number[], bridgeS: number): SpeechRegion[] {
  const regions: SpeechRegion[] = [];
  levels.forEach((level, index) => {
    if (level < VOICE_GATE_DB) return;
    const start = round3(index * WINDOW_S);
    const end = round3((index + 1) * WINDOW_S);
    const last = regions.at(-1);
    if (last !== undefined && start - last.end < bridgeS) last.end = end;
    else regions.push({ start, end });
  });
  return regions;
}

/**
 * The gain envelope of the ducked music, as an ffmpeg expression of `t`: 1 away from speech,
 * `10^(-depth/20)` under it, ramping down over `attackS` before each region and up over
 * `releaseS` after it. The regions are bridged by at least `attackS + releaseS`, so no two ramps
 * overlap and the sum of the region terms stays within 0 to 1.
 */
export function duckExpression(
  regions: readonly SpeechRegion[],
  depthDb: number,
  attackS: number,
  releaseS: number,
): string {
  const dip = round3(1 - 10 ** (-depthDb / 20));
  const terms = regions.map(
    ({ start, end }) =>
      `min(clip((t-${round3(start - attackS)})/${attackS},0,1),clip((${round3(end + releaseS)}-t)/${releaseS},0,1))`,
  );
  return `1-${dip}*(${terms.join('+')})`;
}

/**
 * The filter chain of one track on its own timeline: the part it plays, stereo at the mix rate,
 * looped when asked, its level, its fades, then the delay to its start and the padding to the
 * mix length.
 */
export function trackChain(track: PlacedTrack, length: number): string {
  return [
    `atrim=start=${track.from}${track.to === undefined ? '' : `:end=${track.to}`}`,
    'asetpts=PTS-STARTPTS',
    `aformat=sample_rates=${AUDIO_RATE}:channel_layouts=stereo`,
    ...trackTail(track, length),
  ].join(',');
}

/**
 * The fade of one part of a cut track, in samples: the track's edge fade, at most half the part.
 */
function partFade(part: CutPart, fade: number): number {
  return Math.min(fade, Math.floor((part.end - part.start) / 2));
}

/**
 * The filter graph of a cut track (`index` is its input): the asset at the mix rate, each part
 * trimmed at its samples, its mutes applied (a gain per sample, `muteExpression`) and its edges
 * faded (`afade` by samples), the parts joined end to end, then the track's level, fades, delay
 * and padding as in `trackChain`. Ends in `[t<index>]`.
 */
export function cutGraph(
  track: PlacedTrack & { cut: NonNullable<PlacedTrack['cut']> },
  index: number,
  length: number,
): string {
  const { parts, fade } = track.cut;
  const label = (kind: string, part: number) => `[c${index}${kind}${part}]`;
  const graph = [
    `[${index}:a:0]aformat=sample_rates=${AUDIO_RATE}:channel_layouts=stereo,` +
      `asplit=${parts.length}${parts.map((_, k) => label('p', k)).join('')}`,
  ];
  parts.forEach((part, k) => {
    const chain = [`atrim=start_sample=${part.start}:end_sample=${part.end}`];
    const mutes = (track.mutes ?? []).filter(
      (mute) =>
        (mute.from - mute.ramp_ms / 1000) * AUDIO_RATE < part.end &&
        (mute.to + mute.ramp_ms / 1000) * AUDIO_RATE > part.start,
    );
    // The time `t` of the expression is still the asset's: the timestamps start again after it.
    if (mutes.length > 0) {
      chain.push(`aeval=exprs='val(ch)*${muteExpression(mutes, AUDIO_RATE)}':c=same`);
    }
    chain.push('asetpts=PTS-STARTPTS');
    const samples = partFade(part, fade);
    if (samples > 0) {
      chain.push(
        `afade=t=in:ns=${samples}`,
        `afade=t=out:ss=${part.end - part.start - samples}:ns=${samples}`,
      );
    }
    graph.push(`${label('p', k)}${chain.join(',')}${label('q', k)}`);
  });
  graph.push(
    `${parts.map((_, k) => label('q', k)).join('')}concat=n=${parts.length}:v=0:a=1,` +
      `${trackTail(track, length).join(',')}[t${index}]`,
  );
  return graph.join(';');
}

/**
 * Where the joins of the cut tracks and their mutes land on the mix, in samples: a join is the
 * first sample of every part but the first, with the fades on its two sides; a mute is mapped
 * into each part it reaches. Joins and mutes past the mix length are left out.
 */
export function cutMarks(
  tracks: readonly PlacedTrack[],
  length: number,
): { joins: Join[]; mutes: MuteRange[] } {
  const joins: Join[] = [];
  const mutes: MuteRange[] = [];
  const end = Math.round(length * AUDIO_RATE);
  for (const track of tracks) {
    if (track.cut === undefined) continue;
    const { parts, fade } = track.cut;
    // `adelay` places the track in whole milliseconds.
    let offset = (Math.round(track.at * 1000) * AUDIO_RATE) / 1000;
    parts.forEach((part, k) => {
      const previous = parts[k - 1];
      if (previous !== undefined && offset < end) {
        joins.push({
          at: offset,
          fadeBefore: partFade(previous, fade),
          fadeAfter: partFade(part, fade),
        });
      }
      for (const mute of track.mutes ?? []) {
        const from = Math.max(Math.round(mute.from * AUDIO_RATE), part.start);
        const to = Math.min(Math.round(mute.to * AUDIO_RATE), part.end);
        if (to > from && offset + from - part.start < end) {
          mutes.push({
            start: offset + from - part.start,
            end: Math.min(end, offset + to - part.start),
            db: mute.db,
          });
        }
      }
      offset += part.end - part.start;
    });
  }
  return { joins, mutes };
}

/*
 * The steps of a track after the part it plays: the loop, its level, its fades, the delay to its
 * start and the padding to the mix length.
 */
function trackTail(track: PlacedTrack, length: number): string[] {
  const steps: string[] = [];
  if (track.loop) {
    steps.push(
      `aloop=loop=-1:size=${Math.round(track.segment * AUDIO_RATE)}`,
      `atrim=end=${round3(track.plays)}`,
      'asetpts=PTS-STARTPTS',
    );
  }
  steps.push(`volume=${track.level.toFixed(2)}dB`);
  const fadeIn = track.fade_in ?? (track.role === 'music' ? 1 : 0);
  const fadeOut = track.fade_out ?? (track.role === 'music' ? 2 : 0);
  if (fadeIn > 0) steps.push(`afade=t=in:st=0:d=${Math.min(fadeIn, track.plays)}`);
  if (fadeOut > 0) {
    const out = Math.min(fadeOut, track.plays);
    steps.push(`afade=t=out:st=${round3(track.plays - out)}:d=${out}`);
  }
  const delay = Math.round(track.at * 1000);
  // The times are counted again from the samples: after `adelay`, a part cut from the middle of a
  // file can keep times that make the last `atrim` drop it (ffmpeg 9).
  if (delay > 0) steps.push(`adelay=${delay}:all=1`, 'asetpts=N/SR/TB');
  steps.push(`apad=whole_dur=${length}`, `atrim=end=${length}`);
  return steps;
}

/**
 * The filter graph of a mix: each track's chain, one bus per role (`[voice]`, `[music]`,
 * `[sfx]`), the music multiplied by the duck envelope when one is given, and the buses summed
 * into `[mix]`. With `only: 'voice'` it stops at the voice bus as `[mix]`, to find the speech.
 * When the music is ducked, the music bus also goes out before the ducking as `[mdry]` and after
 * it as `[mmeasure]`, to measure the dip.
 */
export function mixGraph(
  tracks: readonly PlacedTrack[],
  length: number,
  duck: string | undefined,
  only?: 'voice',
): { graph: string; measures: boolean } {
  const used = tracks.flatMap((track, index) =>
    only === undefined || track.role === only ? [{ track, index }] : [],
  );
  const parts = used.map(({ track, index }) =>
    track.cut === undefined
      ? `[${index}:a:0]${trackChain(track, length)}[t${index}]`
      : cutGraph({ ...track, cut: track.cut }, index, length),
  );
  const bus = (role: string): string | undefined => {
    const labels = used.flatMap(({ track, index }) => (track.role === role ? [`[t${index}]`] : []));
    if (labels.length === 0) return undefined;
    if (labels.length === 1) return labels[0];
    parts.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0[${role}]`);
    return `[${role}]`;
  };
  const voice = bus('voice');
  let music = bus('music');
  const sfx = bus('sfx');
  const measures = music !== undefined && duck !== undefined;
  if (measures) {
    parts.push(
      `${music}asplit=2[mdry][mduck]`,
      `[mduck]asetnsamples=n=${DUCK_FRAME_SAMPLES},volume='${duck}':eval=frame[ducked]`,
      '[ducked]asplit=2[mout][mmeasure]',
    );
    music = '[mout]';
  }
  const buses = [voice, music, sfx].filter((label) => label !== undefined);
  parts.push(
    buses.length === 1
      ? `${buses[0]}anull[mix]`
      : `${buses.join('')}amix=inputs=${buses.length}:normalize=0[mix]`,
  );
  return { graph: parts.join(';'), measures };
}

/*
 * The parts of a track with segments or mutes in samples, with its edge fade: the segments with
 * `edge_fade_ms` (`EDGE_FADE_MS` when absent), or the one part from `from` to `end` with no fade.
 * Undefined for a track with neither, which plays through `trackChain`.
 */
function cutOf(track: MixTrack, end: number): PlacedTrack['cut'] {
  if (track.segments === undefined && track.mutes === undefined) return undefined;
  const sample = (seconds: number) => Math.round(seconds * AUDIO_RATE);
  const parts = (track.segments ?? [{ from: track.from, to: end }]).map((part) => ({
    start: sample(part.from),
    end: sample(part.to),
  }));
  const fadeMs = track.segments === undefined ? 0 : (track.edge_fade_ms ?? EDGE_FADE_MS);
  return { parts, fade: sample(fadeMs / 1000) };
}

/*
 * The filters that keep only what a track plays, to measure its loudness: its segments (whole
 * audio frames, close enough for a level), else `from` to `end`.
 */
function playedChain(track: MixTrack, end: number): string {
  if (track.segments === undefined) return `atrim=start=${track.from}:end=${end}`;
  const parts = track.segments.map(({ from, to }) => `between(t,${from},${to})`);
  return `aselect='${parts.join('+')}',asetpts=N/SR/TB`;
}

/*
 * Finds each track's asset, measures it, and sets its level and the length of the part it plays.
 */
async function placeTracks(projectDir: string, spec: MixSpec): Promise<PlacedTrack[]> {
  const placed: PlacedTrack[] = [];
  for (const track of spec.tracks) {
    const record = findAsset(projectDir, track.asset);
    if (record === undefined) {
      throw new ToolFailure(
        `the mix spec names no asset ${track.asset}`,
        'use asset ids from mycs status --json',
      );
    }
    if (record.type !== 'audio' && record.type !== 'video') {
      throw new ToolFailure(
        `track ${track.asset} is ${record.type}; a mix track must be audio or a video with sound`,
        'pass an audio asset',
      );
    }
    const file = assetFile(projectDir, record);
    const info = await probeMedia(file);
    if (info.audio === undefined) {
      throw new ToolFailure(`${track.asset} has no audio stream`, 'pass an asset with sound');
    }
    const end = Math.min(track.to ?? info.duration_s, info.duration_s);
    const late = track.segments?.find((part) => part.to > info.duration_s + 0.001);
    if (late !== undefined) {
      throw new ToolFailure(
        `track ${track.asset} has a segment to ${late.to} s, past its end at ${round3(info.duration_s)} s`,
        'end every segment inside the asset',
      );
    }
    const cut = cutOf(track, end);
    const segment = round3(
      cut === undefined
        ? end - track.from
        : cut.parts.reduce((sum, part) => sum + part.end - part.start, 0) / AUDIO_RATE,
    );
    if (segment <= 0) {
      throw new ToolFailure(
        `track ${track.asset} plays nothing: from ${track.from} s is past its end at ${round3(info.duration_s)} s`,
        'set from inside the asset',
      );
    }
    const report = await measureLoudness(file, `I=${TRACK_LUFS}`, playedChain(track, end));
    const measured = Number(report?.['input_i']);
    // A track too short or too quiet to measure (a click) keeps its own level.
    const levelling = Number.isFinite(measured) ? TRACK_LUFS - measured : 0;
    placed.push({
      ...track,
      file,
      segment,
      plays: segment,
      level: round3(levelling + (track.gain_db ?? ROLE_GAIN_DB[track.role])),
      ...(cut === undefined ? {} : { cut }),
    });
  }
  return placed;
}

/*
 * Renders one graph's `[mix]`, and the music bus before and after the ducking (`[mdry]`,
 * `[mmeasure]`) when the graph has them, from the tracks' files.
 */
async function render(
  tracks: readonly PlacedTrack[],
  graph: { graph: string; measures: boolean },
  out: string[],
  musicBuses?: { dry: string; ducked: string },
): Promise<void> {
  const bus = (label: string, file: string) => [
    '-map',
    label,
    '-ac',
    '1',
    '-ar',
    String(BUS_RATE),
    '-c:a',
    'pcm_f32le',
    file,
  ];
  await runMedia('ffmpeg', [
    ...['-v', 'error', '-y'],
    ...tracks.flatMap((track) => ['-i', track.file]),
    ...['-filter_complex', graph.graph, '-map', '[mix]', ...out],
    ...(graph.measures && musicBuses !== undefined
      ? [...bus('[mdry]', musicBuses.dry), ...bus('[mmeasure]', musicBuses.ducked)]
      : []),
  ]);
}

/**
 * `audio.mix`: mixes the voice, music and effect tracks of a mix spec on one timeline: each track
 * levelled to one loudness and moved by its gain, fades, looped beds, the music ducked under the
 * speech of the voice bus by `duck.depth_db` with attack and release ramps, then the whole mix
 * brought to the spec's loudness under its true-peak ceiling (two passes), as a 48 kHz stereo
 * 16-bit WAV. A track's segments are joined and faded, and its mutes applied, at sample
 * precision (the baked sound of a clip with cuts and muted words). Checks the loudness, the true
 * peak, clipped samples, the length, the measured ducking depth, dead air, each join against
 * the bed around it (`edges`) and each mute from its first sample (`mutes`).
 */
export const audioMix: ToolRun = async (input) => {
  const given = String(input.values['spec']);
  const spec = readMixSpec(isAbsolute(given) ? given : join(input.projectDir, given));
  const tracks = await placeTracks(input.projectDir, spec);
  const length = round3(mixLength(spec, tracks));
  for (const track of tracks) {
    const plays = track.loop ? length - track.at : Math.min(track.segment, length - track.at);
    if (plays <= 0) {
      throw new ToolFailure(
        `track ${track.asset} starts at ${track.at} s, after the mix ends at ${length} s`,
        'move the track earlier or set a longer length_s',
      );
    }
    track.plays = round3(plays);
  }
  const attack = spec.duck.attack_ms / 1000;
  const release = spec.duck.release_ms / 1000;
  const hasVoice = tracks.some((track) => track.role === 'voice');
  const hasMusic = tracks.some((track) => track.role === 'music');
  const ducks = hasVoice && hasMusic && spec.duck.depth_db > 0;
  let voiceLevels: number[] | undefined;
  let duck: string | undefined;
  let regions: SpeechRegion[] = [];
  if (ducks) {
    // The voice bus alone first: its speech keys the ducking of the music.
    const voiceBus = join(input.outDir, 'voice-bus.wav');
    await render(tracks, mixGraph(tracks, length, undefined, 'voice'), [
      ...['-ac', '1', '-ar', String(BUS_RATE), '-c:a', 'pcm_f32le', voiceBus],
    ]);
    voiceLevels = windowLevels(await decodeMono(voiceBus, BUS_RATE), BUS_RATE);
    regions = speechRegions(voiceLevels, attack + release);
    if (regions.length > 0) duck = duckExpression(regions, spec.duck.depth_db, attack, release);
  }
  const graph = mixGraph(tracks, length, duck);
  const mixed = join(input.outDir, 'mixed.wav');
  const musicBuses = {
    dry: join(input.outDir, 'music-dry.wav'),
    ducked: join(input.outDir, 'music-ducked.wav'),
  };
  await render(tracks, graph, ['-c:a', 'pcm_f32le', mixed], musicBuses);
  const level = await loudnessFilter(mixed, {
    lufs: spec.lufs,
    ceilingDbtp: spec.true_peak - PEAK_MARGIN_DB,
    rate: AUDIO_RATE,
  });
  const file = join(input.outDir, 'mix.wav');
  await runMedia('ffmpeg', [
    ...['-v', 'error', '-y', '-i', mixed, '-af', level],
    ...['-ar', String(AUDIO_RATE), '-c:a', 'pcm_s16le', file],
  ]);
  const made = await probeMedia(file);
  const levels = await measureAudio(file, made.duration_s, DEAD_AIR);
  let depth: DuckingDepth | undefined;
  if (graph.measures && voiceLevels !== undefined) {
    const levelsOf = async (bus: string) => windowLevels(await decodeMono(bus, BUS_RATE), BUS_RATE);
    depth = duckingDepth(
      voiceLevels,
      await levelsOf(musicBuses.dry),
      await levelsOf(musicBuses.ducked),
      attack + release,
    );
  }
  const marks = cutMarks(tracks, length);
  const steps = joinSteps(await decodeMono(file, AUDIO_RATE), AUDIO_RATE, marks.joins);
  let mutes: MuteDepth[] = [];
  if (marks.mutes.length > 0) {
    // The muted tracks alone, with their mutes and without: other tracks would fill the dip.
    const muted = tracks.filter((track) => (track.mutes ?? []).length > 0);
    const bus = async (list: PlacedTrack[], name: string) => {
      const path = join(input.outDir, name);
      await render(list, mixGraph(list, length, undefined), [
        ...['-ac', '1', '-ar', String(AUDIO_RATE), '-c:a', 'pcm_f32le', path],
      ]);
      return decodeMono(path, AUDIO_RATE);
    };
    mutes = muteDepths(
      await bus(muted, 'muted.wav'),
      await bus(
        muted.map((track) => ({ ...track, mutes: [] })),
        'unmuted.wav',
      ),
      AUDIO_RATE,
      marks.mutes,
    );
  }
  return {
    file,
    checks: [
      loudnessTargetCheck(levels.loudness, spec.lufs, LOUDNESS_TOLERANCE_LU),
      truePeakCeilingCheck(levels.loudness, spec.true_peak),
      clippingCheck(levels),
      durationMatchCheck(made.duration_s, length, DURATION_TOLERANCE_S, 'the mix length'),
      ducks
        ? duckingCheck(depth, spec.duck.depth_db)
        : { name: 'ducking', verdict: 'pass', evidence: NOTHING_TO_DUCK },
      deadAirCheck(levels, DEAD_AIR.db, DEAD_AIR.minS),
      edgesCheck(steps),
      mutesCheck(mutes),
    ],
    parents: [...new Set(tracks.map((track) => track.asset))],
    settings: {
      length_s: length,
      tracks: tracks.map((track) => ({
        asset: track.asset,
        role: track.role,
        level_db: track.level,
        ...(track.segments === undefined
          ? {}
          : {
              segments: track.segments.length,
              edge_fade_ms: track.edge_fade_ms ?? EDGE_FADE_MS,
            }),
        ...(track.mutes === undefined ? {} : { mutes: track.mutes.length }),
      })),
      speech_regions: regions.length,
      ...(depth === undefined ? {} : { ducking_measured_db: depth.depth_db }),
    },
  };
};
