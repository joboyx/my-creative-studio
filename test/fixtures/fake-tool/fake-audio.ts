import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Device } from '../../../src/core/devices.js';
import { TOOL_RUNS } from '../../../src/tools/index.js';
import { makeBeats } from '../../../src/tools/audio/beats.js';
import { MODEL_STEMS, makeSeparate } from '../../../src/tools/audio/separate.js';

/**
 * The environment variable that names a file the fake separation appends one line to per run, so
 * a test can count how often the stems were made.
 */
export const FAKE_SEPARATE_LOG_ENV = 'MYCS_FAKE_SEPARATE_LOG';

/**
 * The environment variable with the device list (comma-separated, fastest first) the fake
 * machine has, for the device choice of audio.separate; `cpu` when unset.
 */
export const FAKE_DEVICES_ENV = 'MYCS_FAKE_DEVICES';

/**
 * The tempo of the beat grid the fake beat tracker writes, in BPM.
 */
export const FAKE_TEMPO_BPM = 120;

/*
 * In the test bundle, audio.separate runs the real tool around a fake runner: no uv, no torch.
 * Each "stem" is the source at a share of its level (vocals one half, the others one sixth each),
 * so the four add up to the source and the stems_sum check measures a real sum.
 */
TOOL_RUNS['audio.separate'] = makeSeparate(
  async ({ media, outDir, model, device }) => {
    const log = process.env[FAKE_SEPARATE_LOG_ENV];
    if (log !== undefined) writeFileSync(log, `${model} ${device}\n`, { flag: 'a' });
    writeFileSync(join(outDir, 'device.json'), JSON.stringify({ asked: device, used: device }));
    for (const stem of MODEL_STEMS) {
      const share = stem === 'vocals' ? 0.5 : 1 / 6;
      execFileSync('ffmpeg', [
        ...['-v', 'error', '-y', '-i', media, '-map', '0:a:0'],
        ...[
          '-af',
          `volume=${share}`,
          '-ar',
          '44100',
          '-c:a',
          'pcm_f32le',
          join(outDir, `${stem}.wav`),
        ],
      ]);
    }
  },
  () => (process.env[FAKE_DEVICES_ENV] ?? 'cpu').split(',') as Device[],
);

/*
 * In the test bundle, audio.beats runs the real tool around a fake runner: no uv, no librosa. It
 * writes a steady grid at FAKE_TEMPO_BPM over the length of the source, a downbeat every bar.
 */
TOOL_RUNS['audio.beats'] = makeBeats(async ({ media, out, beatsPerBar }) => {
  const duration = Number(
    execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', media],
      {
        encoding: 'utf8',
      },
    ).trim(),
  );
  const step = 60 / FAKE_TEMPO_BPM;
  const beats: number[] = [];
  for (let time = step / 2; time < duration; time += step)
    beats.push(Math.round(time * 1000) / 1000);
  writeFileSync(
    out,
    JSON.stringify({
      tempo_bpm: FAKE_TEMPO_BPM,
      beats_per_bar: beatsPerBar,
      duration_s: duration,
      beats,
      downbeats: beats.filter((_, index) => index % beatsPerBar === 0),
      strength: beats.map((_, index) => (index % beatsPerBar === 0 ? 1 : 0.5)),
    }),
  );
});
