import { describe, expect, it } from 'vitest';
import { type ModelEntry, estimateCost, modelEntryProblems } from '../src/core/schema/models.js';
import {
  bestLag,
  faceCheck,
  loudnessPerFrame,
  syncCheck,
  talkingDuration,
} from '../src/tools/paid/talking.js';

// Syllable-like bursts: on while the sum of two unrelated sines is high, so no shift repeats it.
const burst = (t: number) =>
  Math.sin(2 * Math.PI * 1.3 * t) + Math.sin(2 * Math.PI * 2.9 * t) > 0.5;
const series = (frames: number, fps: number, lagS: number) =>
  Array.from({ length: frames }, (_, i) => (i / fps - lagS >= 0 && burst(i / fps - lagS) ? 1 : 0));

describe('the A/V sync measurement', () => {
  it('finds the lag at which the mouth follows the sound', () => {
    const sound = series(100, 25, 0);

    expect(bestLag(sound, series(100, 25, 0.12), 12)).toMatchObject({ lag: 3 });
    expect(bestLag(sound, series(100, 25, -0.08), 12)).toMatchObject({ lag: -2 });
  });

  it('passes an offset of two frames at 25 fps and fails three', () => {
    const track = (lagS: number) => ({
      fps: 25,
      frames: series(100, 25, lagS).map((mouth) => ({ face: true, mouth })),
    });
    const sound = series(100, 25, 0);

    expect(syncCheck(track(0.08), sound)).toMatchObject({ value: 0.08, verdict: 'pass' });
    expect(syncCheck(track(0.12), sound)).toMatchObject({ value: 0.12, verdict: 'fail' });
    expect(syncCheck(track(-0.12), sound)).toMatchObject({
      value: -0.12,
      verdict: 'fail',
      evidence: expect.stringMatching(/^the mouth moves before the sound/),
    });
  });

  it('reports not_run, not a zero offset, when the mouth does not follow the sound', () => {
    const still = { fps: 25, frames: series(100, 25, 0).map(() => ({ face: true, mouth: 1 })) };

    expect(syncCheck(still, series(100, 25, 0))).toMatchObject({
      name: 'av_sync',
      verdict: 'not_run',
    });
  });

  it('measures loudness centred on each frame time', () => {
    // 4 frames at 1 fps of a signal at 4 samples per second, loud from 2 s on: frame 2 covers
    // 1.5 to 2.5 s, half of it loud.
    const samples = Float32Array.from({ length: 16 }, (_, i) => (i >= 8 ? 1 : 0));

    expect(loudnessPerFrame(samples, 4, 1, 4)).toEqual([0, 0, Math.sqrt(2 / 4), 1]);
  });
});

describe('the face and duration checks', () => {
  it('passes a face in 90% of the frames and fails fewer', () => {
    const frames = (withFace: number) =>
      Array.from({ length: 10 }, (_, i) => ({ face: i < withFace, mouth: null }));

    expect(faceCheck({ fps: 25, frames: frames(9) })).toMatchObject({
      value: 0.9,
      verdict: 'pass',
    });
    expect(faceCheck({ fps: 25, frames: frames(8) })).toMatchObject({
      value: 0.8,
      verdict: 'fail',
    });
  });

  it('holds the video to the audio length within half a second', () => {
    expect(talkingDuration(10.4, 10)).toMatchObject({ verdict: 'pass', threshold: '10 ± 0.5' });
    expect(talkingDuration(9.2, 10)).toMatchObject({ verdict: 'fail' });
  });
});

describe('a cost that follows the length of an input', () => {
  const entry: ModelEntry = {
    id: 'fal-test-lipsync',
    provider: 'fal',
    model: 'test/lipsync',
    capability: 'video.lipsync',
    description: 'A lip-sync model for the test.',
    inputs: { video: { required: true }, audio: { required: true } },
    output: { ext: 'mp4' },
    cost: {
      per: 'second',
      usd: 0.005,
      min_usd: 0.2,
      length_of: ['audio', 'video'],
      extra_s: 1,
      source: 'https://example.com/pricing',
    },
    checked: '2026-12-03',
  };

  it('reserves on the input length plus the overrun, never under the minimum', () => {
    expect(estimateCost(entry, {}, { worstCase: true, inputSeconds: 10 })).toBe(0.2);
    expect(estimateCost(entry, {}, { worstCase: true, inputSeconds: 59 })).toBe(0.3);
    expect(estimateCost(entry, {}, { measuredSeconds: 80 })).toBe(0.4);
  });

  it('flags a length_of input the model does not take', () => {
    const broken = { ...entry, inputs: { video: { required: true } } };

    expect(modelEntryProblems(broken)).toEqual(['cost.length_of "audio" is not an input']);
    expect(modelEntryProblems(entry)).toEqual([]);
  });
});
