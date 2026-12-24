import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type KnownEvent, beatsFile, readAssets, readEvents } from '../src/core/index.js';
import { FAKE_TOOL_BUNDLE, cliRunner } from './cli/bundle.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

/*
 * The local audio tools through the built CLI on short audio made by ffmpeg. audio.clean and
 * audio.mix run for real; audio.separate and audio.beats run the real tool around the fake
 * runners of the test bundle (no uv, no torch, no librosa).
 */

let project: string;
let home: string;
let scratch: string;

beforeEach(() => {
  devices = 'cpu';
  project = makeTempDir('mycs-audio-');
  home = makeTempDir('mycs-audio-home-');
  scratch = makeTempDir('mycs-audio-scratch-');
});

afterEach(() => {
  for (const dir of [project, home, scratch]) removeTempDir(dir);
});

let devices = 'cpu';

const cli = cliRunner({
  project: () => project,
  home: () => home,
  bundle: FAKE_TOOL_BUNDLE,
  env: () => ({
    MYCS_FAKE_SEPARATE_LOG: join(scratch, 'separations.log'),
    MYCS_FAKE_DEVICES: devices,
  }),
});

/*
 * A speech stand-in: a 220 Hz tone that sounds for 0.6 s of every second (words and pauses) over
 * quiet hiss, `seconds` long.
 */
const VOICE = (seconds: number) =>
  `aevalsrc=0.3*sin(2*PI*220*t)*lt(mod(t\\,1)\\,0.6)+0.01*(random(0)-0.5):d=${seconds}:s=48000`;

/*
 * Makes `sources/<name>` from one lavfi audio source and adds it as an asset; returns its id.
 */
function addAudio(name: string, source: string): string {
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    source,
    join(project, 'sources', name),
  ]);
  return cli.ok(
    'asset',
    'add',
    `sources/${name}`,
    '--licence',
    'generated',
    '--source',
    'made for the test',
  )['asset_id'] as string;
}

function quickRun(): void {
  cli.ok('init');
  cli.ok('run', 'start', '--title', 'Trail teaser', '--size', 'quick');
}

const checksOf = (json: Record<string, unknown> | undefined) =>
  Object.fromEntries(
    ((json?.['checks'] ?? []) as { name: string; verdict: string }[]).map((check) => [
      check.name,
      check.verdict,
    ]),
  );

describe('audio.clean', SLOW, () => {
  it('denoises and brings the sound to the asked loudness; every check passes', () => {
    quickRun();
    const voice = addAudio('voice.wav', VOICE(4));

    const result = cli.json('run', 'audio.clean', '--source', voice, '--lufs', '-18');

    expect(result.status).toBe(0);
    expect(checksOf(result.json)).toEqual({
      loudness: 'pass',
      true_peak: 'pass',
      clipping: 'pass',
      duration: 'pass',
      noise: 'pass',
      speech_kept: 'pass',
    });
    expect(readAssets(project).at(-1)?.made.settings).toMatchObject({
      filters: 'highpass=f=80,afftdn=nr=12:nf=-50:tn=1',
    });
  });

  it('does not run the noise check of a loudness-only clean (denoise 0) and names why', () => {
    quickRun();
    const voice = addAudio('voice.wav', VOICE(4));

    const result = cli.json(
      ...['run', 'audio.clean', '--source', voice],
      ...['--denoise', '0', '--highpass', '0', '--lufs', '-12'],
    );

    expect(result.status).toBe(0);
    expect(checksOf(result.json)).toEqual({
      loudness: 'pass',
      true_peak: 'pass',
      clipping: 'pass',
      duration: 'pass',
      noise: 'not_run',
      speech_kept: 'pass',
    });
    const checks = (readEvents(project) as KnownEvent[]).filter((e) => e.type === 'check');
    expect(checks.find((e) => e.data.name === 'noise')?.data).toMatchObject({
      verdict: 'not_run',
      evidence: 'denoise is off (denoise 0): this clean only sets the loudness',
    });
    expect(readAssets(project).at(-1)?.made.settings).toMatchObject({ filters: 'anull' });
  });

  it('refuses an image source with exit 1 and names what it needs', () => {
    quickRun();
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=red:s=16x16',
      '-frames:v',
      '1',
      join(project, 'sources', 'still.png'),
    ]);
    const still = cli.ok(
      'asset',
      'add',
      'sources/still.png',
      '--licence',
      'generated',
      '--source',
      'test',
    )['asset_id'] as string;

    const result = cli.text('run', 'audio.clean', '--source', still);

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr.trim().split('\n').at(-1) ?? '')).toEqual({
      error: `audio.clean needs an audio or video asset; ${still} is image`,
      hint: 'pass the asset_id of an audio file or of a video with sound',
    });
  });
});

describe('audio.mix', SLOW, () => {
  it('ducks a looped bed 12 dB under the voice and brings the mix to -16 LUFS', () => {
    quickRun();
    const voice = addAudio('voice.wav', VOICE(6));
    const bed = addAudio('bed.wav', 'sine=frequency=440:duration=3:sample_rate=48000');
    writeFileSync(
      join(project, 'work-mix.json'),
      JSON.stringify({
        length_s: 8,
        tracks: [
          { asset: voice, role: 'voice', at: 1 },
          { asset: bed, role: 'music', loop: true },
        ],
      }),
    );

    const result = cli.json('run', 'audio.mix', '--spec', 'work-mix.json', '--slot', 'mix');

    expect(result.status).toBe(0);
    expect(checksOf(result.json)).toEqual({
      loudness: 'pass',
      true_peak: 'pass',
      clipping: 'pass',
      duration: 'pass',
      ducking: 'pass',
      silence: 'pass',
      edges: 'pass',
      mutes: 'pass',
    });
    expect(result.json?.['parents']).toEqual([voice, bed]);
    const settings = readAssets(project).at(-1)?.made.settings as Record<string, unknown>;
    expect(settings['ducking_measured_db']).toBeCloseTo(12, 0);
    // The 0.4 s pauses are shorter than the attack and release (0.45 s), so the bed stays down
    // through all six "words": one region, no pumping.
    expect(settings['speech_regions']).toBe(1);
  });

  /*
   * A loud steady bed: a 201 Hz tone with light hiss. The segments 0.5–1.5 s and 2.3–3.3 s join
   * mid-cycle (the tone is at 0 at 1.5 s and near its peak at 2.3 s), so a hard cut clicks.
   */
  const BED = 'aevalsrc=0.5*sin(2*PI*201*t)+0.01*(random(0)-0.5):d=4:s=48000';
  const SEGMENTS = [
    { from: 0.5, to: 1.5 },
    { from: 2.3, to: 3.3 },
  ];

  function bakeSpec(name: string, bed: string, track: Record<string, unknown>): void {
    writeFileSync(
      join(project, name),
      JSON.stringify({ lufs: -14, tracks: [{ asset: bed, role: 'voice', ...track }] }),
    );
  }

  // The samples of a WAV the run made, as mono floats.
  function samplesOf(result: { json?: Record<string, unknown> }): Float32Array {
    const file = join(project, String(result.json?.['path']));
    const out = execFileSync(
      'ffmpeg',
      ['-v', 'error', '-i', file, '-ac', '1', '-f', 'f32le', '-'],
      {
        maxBuffer: 64 * 1024 * 1024,
      },
    );
    return new Float32Array(out.buffer, out.byteOffset, out.length / 4);
  }

  const peakOf = (samples: Float32Array, from: number, to: number) =>
    samples.slice(from, to).reduce((peak, value) => Math.max(peak, Math.abs(value)), 0);

  it('bakes the joined segments with faded edges and a mute silent from its first sample', () => {
    quickRun();
    const bed = addAudio('bed.wav', BED);
    // The mute covers 2.5–2.8 s of the asset: 1.2–1.5 s of the joined sound.
    bakeSpec('bake.json', bed, { segments: SEGMENTS, mutes: [{ from: 2.5, to: 2.8 }] });

    const result = cli.json('run', 'audio.mix', '--spec', 'bake.json');

    expect(result.status).toBe(0);
    expect(checksOf(result.json)).toMatchObject({
      loudness: 'pass',
      duration: 'pass',
      edges: 'pass',
      mutes: 'pass',
    });
    const samples = samplesOf(result);
    expect(samples.length).toBe(96_000);
    // Silent from the first sample of the range (16-bit: no sample over -80 dBFS) …
    expect(peakOf(samples, 57_600, 72_000)).toBeLessThan(1e-4);
    // … loud before its 20 ms ramp, and the fade reaches silence at the join.
    expect(peakOf(samples, 50_000, 56_000)).toBeGreaterThan(0.3);
    expect(peakOf(samples, 47_990, 48_010)).toBeLessThan(0.01);
    expect(readAssets(project).at(-1)?.made.settings).toMatchObject({
      tracks: [{ asset: bed, segments: 2, edge_fade_ms: 30, mutes: 1 }],
    });
  });

  it('plays each part of a file at its place in the mix', () => {
    quickRun();
    const tone = addAudio('tone.wav', 'sine=frequency=440:duration=10:sample_rate=48000');
    writeFileSync(
      join(project, 'parts.json'),
      JSON.stringify({
        length_s: 6,
        tracks: [
          { asset: tone, role: 'voice', at: 0, from: 1, to: 2 },
          { asset: tone, role: 'voice', at: 2, from: 3, to: 4 },
          { asset: tone, role: 'voice', at: 4, from: 7, to: 8 },
        ],
      }),
    );

    const result = cli.json('run', 'audio.mix', '--spec', 'parts.json');

    expect(result.status).toBe(0);
    const samples = samplesOf(result);
    const loud = [0, 1, 2, 3, 4, 5].map(
      (second) => peakOf(samples, (second + 0.2) * 48_000, (second + 0.8) * 48_000) > 0.05,
    );
    expect(loud).toEqual([true, false, true, false, true, false]);
  });

  it('passes the ducking check when no music plays under a voice', () => {
    quickRun();
    const voice = addAudio('voice.wav', VOICE(3));
    const bed = addAudio('bed.wav', 'sine=frequency=440:duration=3:sample_rate=48000');
    const mixOf = (name: string, spec: Record<string, unknown>) => {
      writeFileSync(join(project, name), JSON.stringify(spec));
      return checksOf(cli.json('run', 'audio.mix', '--spec', name).json);
    };

    const musicOnly = mixOf('music.json', { tracks: [{ asset: bed, role: 'music' }] });
    const duckingOff = mixOf('off.json', {
      tracks: [
        { asset: voice, role: 'voice' },
        { asset: bed, role: 'music' },
      ],
      duck: { depth_db: 0 },
    });
    const oneAfterTheOther = mixOf('after.json', {
      length_s: 8,
      tracks: [
        { asset: voice, role: 'voice' },
        { asset: bed, role: 'music', at: 4 },
      ],
    });

    for (const checks of [musicOnly, duckingOff, oneAfterTheOther]) {
      expect(checks).toMatchObject({ ducking: 'pass' });
    }
  });

  it('fails the edges check on a hard cut over a loud bed, naming the join', () => {
    quickRun();
    const bed = addAudio('bed.wav', BED);
    bakeSpec('hard.json', bed, { segments: SEGMENTS, edge_fade_ms: 0 });

    const result = cli.json('run', 'audio.mix', '--spec', 'hard.json');

    expect(result.status).toBe(0);
    const edges = (readEvents(project) as KnownEvent[]).find(
      (event) => event.type === 'check' && event.data.name === 'edges',
    );
    expect(edges?.data).toMatchObject({
      verdict: 'fail',
      value: 1,
      evidence: expect.stringMatching(/^join at 1 s: high band: /),
    });
  });

  it('fails with exit 1 and names each problem of a spec that does not parse', () => {
    quickRun();
    writeFileSync(join(project, 'bad-mix.json'), JSON.stringify({ lufs: -2, tracks: [] }));

    const result = cli.text('run', 'audio.mix', '--spec', 'bad-mix.json');

    expect(result.status).toBe(1);
    const error = JSON.parse(result.stderr.trim().split('\n').at(-1) ?? '') as { error: string };
    expect(error.error).toContain('the mix spec is not valid');
    expect(error.error).toContain('lufs');
    expect(error.error).toContain('tracks');
  });
});

describe('audio.separate', SLOW, () => {
  it('returns one stem whose four parts add up to the source, and separates a source only once', () => {
    quickRun();
    const music = addAudio('music.wav', 'sine=frequency=330:duration=3:sample_rate=44100');

    const vocals = cli.json('run', 'audio.separate', '--source', music);
    const rest = cli.json('run', 'audio.separate', '--source', music, '--stem', 'accompaniment');

    expect(vocals.status).toBe(0);
    expect(checksOf(vocals.json)).toEqual({
      stems_sum: 'pass',
      duration: 'pass',
      clipping: 'pass',
    });
    expect(rest.status).toBe(0);
    expect(rest.json?.['parents']).toEqual([music]);
    const settings = readAssets(project).map((record) => record.made.settings);
    expect(settings.slice(-2)).toEqual([
      expect.objectContaining({
        stem: 'vocals',
        model: 'htdemucs',
        separated: 'new',
        device: 'cpu',
      }),
      expect.objectContaining({
        stem: 'accompaniment',
        model: 'htdemucs',
        separated: 'cache',
        device: 'cpu',
      }),
    ]);
    expect(readFileSync(join(scratch, 'separations.log'), 'utf8')).toBe('htdemucs cpu\n');
    // A stem only splits what the source holds: it inherits ai_made (false here), not set by Demucs.
    expect(readAssets(project).map((record) => record.rights.ai_made)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('runs on the fastest device the machine has, and records it', () => {
    devices = 'mps,cpu';
    quickRun();
    const music = addAudio('music.wav', 'sine=frequency=330:duration=1');

    const result = cli.json('run', 'audio.separate', '--source', music);

    expect(result.status).toBe(0);
    expect(readFileSync(join(scratch, 'separations.log'), 'utf8')).toBe('htdemucs mps\n');
    expect(readAssets(project).at(-1)?.made.settings).toMatchObject({ device: 'mps' });
  });

  it('falls back to the CPU for an asked GPU the machine does not have, and says why', () => {
    devices = 'mps,cpu';
    quickRun();
    const music = addAudio('music.wav', 'sine=frequency=330:duration=1');

    const result = cli.json('run', 'audio.separate', '--source', music, '--device', 'cuda');

    expect(result.status).toBe(0);
    expect(readFileSync(join(scratch, 'separations.log'), 'utf8')).toBe('htdemucs cpu\n');
    expect(readAssets(project).at(-1)?.made.settings).toMatchObject({
      device: 'cpu',
      device_note: 'no cuda device on this machine',
    });
  });

  it('refuses a stem the model does not make', () => {
    quickRun();
    const music = addAudio('music.wav', 'sine=frequency=330:duration=1');

    const result = cli.text('run', 'audio.separate', '--source', music, '--stem', 'piano');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr.trim().split('\n').at(-1) ?? '')).toEqual({
      error: 'audio.separate has no stem "piano"',
      hint: 'use one of: drums, bass, other, vocals, accompaniment',
    });
  });
});

describe('audio.beats', SLOW, () => {
  it('writes a beats file child of the source; a steady 120 BPM grid passes both checks', () => {
    quickRun();
    const music = addAudio('music.wav', 'sine=frequency=330:duration=5');

    const result = cli.json('run', 'audio.beats', '--source', music);

    expect(result.status).toBe(0);
    expect(result.json).toMatchObject({ type: 'text', parents: [music] });
    expect(result.json?.['checks']).toMatchObject([
      { name: 'beats', verdict: 'pass' },
      { name: 'steady', verdict: 'pass' },
    ]);
    const beats = beatsFile.parse(
      JSON.parse(readFileSync(join(project, String(result.json?.['path'])), 'utf8')),
    );
    expect(beats.beats).toEqual([0.25, 0.75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75, 4.25, 4.75]);
    expect(beats.downbeats).toEqual([0.25, 2.25, 4.25]);
  });

  it('refuses a bar of one beat', () => {
    quickRun();
    const music = addAudio('music.wav', 'sine=frequency=330:duration=1');

    const result = cli.text('run', 'audio.beats', '--source', music, '--beats-per-bar', '1');

    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr.trim().split('\n').at(-1) ?? '')).toMatchObject({
      error: '--beats-per-bar 1 is out of range',
    });
  });
});
