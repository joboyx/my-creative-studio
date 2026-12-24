import { describe, expect, it } from 'vitest';
import { detectDevices, pickDevice } from '../../src/core/devices.js';
import { type ModelEntry, estimateCost, mixSpec } from '../../src/core/index.js';
import { beatSpread, beatsCheck, steadyCheck } from '../../src/tools/audio/beats.js';
import { cleanChain } from '../../src/tools/audio/clean.js';
import {
  duckingCheck,
  duckingDepth,
  noiseCheck,
  residualDb,
  speechKeptCheck,
  speechNoise,
  stemsSumCheck,
} from '../../src/tools/audio/compare.js';
import {
  edgesCheck,
  joinSteps,
  muteDepths,
  muteExpression,
  mutesCheck,
} from '../../src/tools/audio/edges.js';
import { parseLevels, percentile, windowLevels } from '../../src/tools/audio/levels.js';
import {
  type PlacedTrack,
  cutMarks,
  duckExpression,
  mixLength,
  speechRegions,
  trackChain,
} from '../../src/tools/audio/mix.js';

/*
 * The pure parts of the audio tools, with literal inputs and expected values.
 */

describe('window levels and percentiles', () => {
  it('measures the RMS of each 50 ms window in dBFS, the empty window at the floor', () => {
    // 1600 samples at 16 kHz: two windows, a full-scale square wave and silence.
    const samples = new Float32Array(1600);
    for (let i = 0; i < 800; i++) samples[i] = i % 2 === 0 ? 0.5 : -0.5;

    const [square, silence] = windowLevels(samples, 16_000);
    expect(square).toBeCloseTo(-6.021, 3);
    expect(silence).toBe(-120);
  });

  it('takes the nearest-rank percentile', () => {
    expect(percentile([5, 1, 4, 2, 3], 0.5)).toBe(3);
    expect(percentile([5, 1, 4, 2, 3], 0.9)).toBe(5);
  });

  it('reads the peak, clipped samples and silences from one ffmpeg log', () => {
    const log = [
      '[Parsed_silencedetect_0] silence_start: 1.5',
      '[Parsed_silencedetect_0] silence_end: 4 | silence_duration: 2.5',
      '[Parsed_volumedetect_1] max_volume: 0.0 dB',
      '[Parsed_volumedetect_1] histogram_0db: 12',
    ].join('\n');

    expect(parseLevels(log, 6)).toMatchObject({
      peak_db: 0,
      clipped: 12,
      silence: [{ start: 1.5, end: 4 }],
    });
  });
});

describe('audio.clean measures', () => {
  it('builds the denoise chain, and turns each step off at 0', () => {
    expect(cleanChain(80, 12)).toBe('highpass=f=80,afftdn=nr=12:nf=-50:tn=1');
    expect(cleanChain(0, 12)).toBe('afftdn=nr=12:nf=-50:tn=1');
    expect(cleanChain(0, 0)).toBe('anull');
  });

  it('passes the noise check when the speech stands further above the floor after the clean', () => {
    const before = speechNoise([-20, -20, -20, -50, -50, -50, -20, -20, -50, -20]);
    const after = speechNoise([-20, -20, -20, -60, -60, -60, -20, -20, -60, -20]);

    expect(before).toEqual({ speech_db: -20, floor_db: -50, snr_db: 30 });
    expect(noiseCheck(before, after)).toMatchObject({ value: 10, verdict: 'pass' });
    expect(noiseCheck(after, before)).toMatchObject({ value: -10, verdict: 'fail' });
  });

  it('fails speech_kept when the clean drops speech windows under the gate', () => {
    const before = [-20, -20, -20, -20, -20, -20, -20, -20, -20, -20];
    const after = [-20, -20, -20, -20, -20, -20, -20, -20, -70, -70];

    expect(speechKeptCheck(before, after)).toMatchObject({ value: 0.8, verdict: 'fail' });
  });
});

describe('audio.mix graph', () => {
  const track = (over: Partial<PlacedTrack>): PlacedTrack => ({
    asset: 'as_1',
    role: 'voice',
    at: 0,
    from: 0,
    loop: false,
    file: '/x.wav',
    plays: 4,
    segment: 4,
    level: -3,
    ...over,
  });

  it('fills the spec defaults', () => {
    expect(mixSpec.parse({ tracks: [{ asset: 'as_1', role: 'voice' }] })).toEqual({
      lufs: -16,
      true_peak: -1,
      duck: { depth_db: 12, attack_ms: 50, release_ms: 400 },
      tracks: [{ asset: 'as_1', role: 'voice', at: 0, from: 0, loop: false }],
    });
  });

  it('takes the length of the last voice or effect, not of a looped bed', () => {
    const spec = mixSpec.parse({ tracks: [{ asset: 'as_1', role: 'voice' }] });

    expect(
      mixLength(spec, [
        { role: 'voice', at: 1.5, segment: 10, loop: false },
        { role: 'sfx', at: 9, segment: 3, loop: false },
        { role: 'music', at: 0, segment: 60, loop: true },
      ]),
    ).toBe(12);
  });

  it('places a looped music bed with its default fades, level and delay', () => {
    expect(
      trackChain(
        track({ role: 'music', loop: true, at: 2, segment: 3, plays: 8, level: -20.89 }),
        10,
      ),
    ).toBe(
      [
        'atrim=start=0',
        'asetpts=PTS-STARTPTS',
        'aformat=sample_rates=48000:channel_layouts=stereo',
        'aloop=loop=-1:size=144000',
        'atrim=end=8',
        'asetpts=PTS-STARTPTS',
        'volume=-20.89dB',
        'afade=t=in:st=0:d=1',
        'afade=t=out:st=6:d=2',
        'adelay=2000:all=1',
        'asetpts=N/SR/TB',
        'apad=whole_dur=10',
        'atrim=end=10',
      ].join(','),
    );
  });

  it('bridges pauses shorter than the ramps into one speech region', () => {
    // 50 ms windows: speech, a 100 ms pause, speech, a 600 ms pause, speech.
    const levels = [-20, -20, -90, -90, -20, ...Array<number>(12).fill(-90), -20];

    expect(speechRegions(levels, 0.45)).toEqual([
      { start: 0, end: 0.25 },
      { start: 0.85, end: 0.9 },
    ]);
  });

  it('places the joins and the mutes of a cut track on the mix, in samples', () => {
    const cut = track({
      at: 1,
      segment: 2,
      plays: 2,
      mutes: [{ from: 2.5, to: 2.8, db: -35, ramp_ms: 20 }],
      cut: {
        parts: [
          { start: 24_000, end: 72_000 },
          { start: 96_000, end: 144_000 },
        ],
        fade: 1440,
      },
    });

    expect(cutMarks([cut], 5)).toEqual({
      joins: [{ at: 96_000, fadeBefore: 1440, fadeAfter: 1440 }],
      mutes: [{ start: 120_000, end: 134_400, db: -35 }],
    });
  });

  it('writes a mute at its gain from its first sample, the ramps outside it', () => {
    expect(muteExpression([{ from: 1, to: 1.5, db: -100, ramp_ms: 20 }], 48_000)).toBe(
      '(1-0.999990000*clip(min((t-0.980000000)/0.02,(1.520000000-t)/0.02),0,1))',
    );
  });

  it('writes the duck envelope: 12 dB is a dip of 0.749, with attack and release ramps', () => {
    expect(duckExpression([{ start: 2, end: 5 }], 12, 0.05, 0.4)).toBe(
      '1-0.749*(min(clip((t-1.95)/0.05,0,1),clip((5.4-t)/0.4,0,1)))',
    );
  });
});

describe('cut edges and mutes', () => {
  const RATE = 48_000;
  // A steady noise bed of `amplitude`, the same on every run.
  const noise = (length: number, amplitude: number) => {
    let seed = 7;
    return Float32Array.from({ length }, () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return amplitude * (seed / 1_073_741_824 - 1);
    });
  };
  // A loud bed for 0.5 s, then a bed 20 dB quieter, joined at sample 24000.
  const loudThenQuiet = () => {
    const samples = noise(RATE, 0.3);
    for (let i = 24_000; i < RATE; i++) samples[i] = (samples[i] ?? 0) / 10;
    return samples;
  };

  it('fails a hard cut from a loud bed to a quiet one, naming the step', () => {
    const steps = joinSteps(loudThenQuiet(), RATE, [{ at: 24_000, fadeBefore: 0, fadeAfter: 0 }]);

    expect(steps[0]?.full).toMatchObject({ step_db: 20, pass: false });
    expect(edgesCheck(steps)).toMatchObject({
      verdict: 'fail',
      value: 1,
      evidence: expect.stringMatching(/^join at 0\.5 s: full band: .*\(step 20 dB; /),
    });
  });

  it('passes the same join with a 30 ms fade out and in: both sides dip into the fade', () => {
    const samples = loudThenQuiet();
    for (let i = 0; i < 1440; i++) {
      samples[24_000 - 1 - i] = ((samples[24_000 - 1 - i] ?? 0) * i) / 1440;
      samples[24_000 + i] = ((samples[24_000 + i] ?? 0) * i) / 1440;
    }

    const steps = joinSteps(samples, RATE, [{ at: 24_000, fadeBefore: 1440, fadeAfter: 1440 }]);

    expect(steps[0]?.full.pass).toBe(true);
    expect(steps[0]?.high.pass).toBe(true);
    expect(edgesCheck(steps)).toMatchObject({ verdict: 'pass', value: 0 });
  });

  it('fails a mute that only starts to ramp down at its first sample', () => {
    const dry = noise(RATE, 0.3);
    const muted = (rampStart: number) =>
      dry.map((value, i) => {
        const depth = Math.min(1, Math.max(0, (i - rampStart) / 960));
        return i < 36_000 ? value * (1 - (1 - 1e-5) * depth) : value;
      });
    const range = { start: 24_000, end: 36_000, db: -100 };

    const [onTime] = muteDepths(muted(23_040), dry, RATE, [range]);
    const [late] = muteDepths(muted(24_000), dry, RATE, [range]);

    expect(mutesCheck([onTime!])).toMatchObject({ verdict: 'pass' });
    expect(late?.over_at_s).toBe(0.5);
    expect(mutesCheck([late!])).toMatchObject({
      verdict: 'fail',
      evidence: expect.stringMatching(
        /^0\.5–0\.75 s at -100 dB: first 10 ms .* over its target at 0\.5 s$/,
      ),
    });
  });
});

describe('ducking depth', () => {
  it('measures the dip of the ducked bed against the dry bed, under speech and away from it', () => {
    // 50 ms windows: 10 of speech, then 20 of no speech (the first 9 are the release).
    const voice = [...Array<number>(10).fill(-20), ...Array<number>(20).fill(-100)];
    const dry = Array<number>(30).fill(-30);
    const ducked = [...Array<number>(10).fill(-42), ...Array<number>(20).fill(-30)];

    const depth = duckingDepth(voice, dry, ducked, 0.45);

    expect(depth).toEqual({ depth_db: 12, gap_dip_db: 0, speech_windows: 10, gap_windows: 11 });
    expect(duckingCheck(depth, 12)).toMatchObject({
      value: 12,
      threshold: '12 ±2',
      verdict: 'pass',
    });
    expect(duckingCheck(depth, 20)).toMatchObject({ verdict: 'fail' });
  });

  it('fails a bed that stays down away from speech', () => {
    const depth = { depth_db: 12, gap_dip_db: 6, speech_windows: 10, gap_windows: 10 };

    expect(duckingCheck(depth, 12)).toMatchObject({ verdict: 'fail' });
  });

  it('does not run when no speech was found, and passes with no music under speech', () => {
    const noOverlap = { depth_db: null, gap_dip_db: 0, speech_windows: 0, gap_windows: 10 };

    expect(duckingCheck(undefined, 12)).toMatchObject({ verdict: 'not_run' });
    expect(duckingCheck(noOverlap, 12)).toMatchObject({ verdict: 'pass' });
  });
});

describe('stems', () => {
  it('measures how far the sum of the stems is from the source, in dB under it', () => {
    const source = new Float32Array([0.5, -0.5, 0.5, -0.5]);
    const half = new Float32Array([0.25, -0.25, 0.25, -0.25]);
    const almost = new Float32Array([0.2, -0.2, 0.2, -0.2]);

    expect(residualDb(source, [half, half])).toBe(-120);
    // A difference of 0.05 on a 0.5 signal: 20 dB under it.
    expect(residualDb(source, [half, almost])).toBe(-20);
    expect(stemsSumCheck(-31.8, ['drums', 'vocals'])).toMatchObject({ verdict: 'pass' });
    expect(stemsSumCheck(-12, ['drums', 'vocals'])).toMatchObject({ verdict: 'fail' });
  });
});

describe('beats', () => {
  const file = (beats: number[], tempo = 120) => ({
    tempo_bpm: tempo,
    beats_per_bar: 4,
    duration_s: 10,
    beats,
    downbeats: beats.filter((_, index) => index % 4 === 0),
    strength: beats.map(() => 1),
  });
  const grid = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4];

  it('passes a steady grid at a music tempo', () => {
    expect(beatSpread(grid)).toBe(0);
    expect(beatsCheck(file(grid))).toMatchObject({ value: 8, verdict: 'pass' });
    expect(steadyCheck(file(grid))).toMatchObject({ value: 0, verdict: 'pass' });
  });

  it('fails too few beats, a tempo out of range, and a pulse that drifts', () => {
    expect(beatsCheck(file(grid.slice(0, 7)))).toMatchObject({ verdict: 'fail' });
    expect(beatsCheck(file(grid, 300))).toMatchObject({ verdict: 'fail' });
    // Gaps of 0.5 and 1 s: they spread by a third of their mean.
    expect(steadyCheck(file([0, 0.5, 1.5, 2, 3]))).toMatchObject({ value: 0.333, verdict: 'fail' });
  });
});

describe('model devices', () => {
  const machine = (platform: NodeJS.Platform, arch: string, nvidia?: string) => ({
    platform,
    arch,
    run: () => (nvidia === undefined ? { code: null, stdout: '' } : { code: 0, stdout: nvidia }),
  });

  it('finds an NVIDIA GPU, an Apple GPU, and always the CPU', () => {
    expect(detectDevices(machine('linux', 'x64', 'GPU 0: NVIDIA L4 (UUID: GPU-1)\n'))).toEqual([
      'cuda',
      'cpu',
    ]);
    expect(detectDevices(machine('darwin', 'arm64'))).toEqual(['mps', 'cpu']);
    expect(detectDevices(machine('darwin', 'x64'))).toEqual(['cpu']);
    expect(detectDevices(machine('linux', 'x64', 'No devices were found\n'))).toEqual(['cpu']);
  });

  it('picks the fastest with auto, and falls back to the CPU for a missing GPU', () => {
    expect(pickDevice(['cuda', 'mps', 'cpu'], 'auto')).toEqual({ device: 'cuda' });
    expect(pickDevice(['mps', 'cpu'], 'auto')).toEqual({ device: 'mps' });
    expect(pickDevice(['cpu'], 'auto')).toEqual({ device: 'cpu' });
    expect(pickDevice(['mps', 'cpu'], 'cpu')).toEqual({ device: 'cpu' });
    expect(pickDevice(['mps', 'cpu'], 'cuda')).toEqual({
      device: 'cpu',
      reason: 'no cuda device on this machine',
    });
  });
});

describe('audio cost models', () => {
  const entry = (cost: ModelEntry['cost']): ModelEntry => ({
    id: 'test-model',
    provider: 'replicate',
    model: 'owner/model',
    capability: 'sfx.generate',
    description: 'a test model',
    inputs: { source: { required: true } },
    output: { ext: 'wav' },
    cost,
    checked: '2026-12-03',
  });

  it('reserves the longest run of a run-time price and settles the reported run time', () => {
    const model = entry({
      per: 'run-second',
      usd: 0.000975,
      max_s: 300,
      source: 'https://example.org',
    });

    expect(estimateCost(model, {}, { worstCase: true })).toBe(0.2925);
    expect(estimateCost(model, {}, { runSeconds: 3.77 })).toBe(0.003676);
  });

  it('prices each started minute of the input', () => {
    const model = entry({ per: 'input-minute', usd: 2.2, source: 'https://example.org' });

    expect(estimateCost(model, {}, { inputSeconds: 1 })).toBe(2.2);
    expect(estimateCost(model, {}, { inputSeconds: 60 })).toBe(2.2);
    expect(estimateCost(model, {}, { inputSeconds: 90 })).toBe(4.4);
  });
});
