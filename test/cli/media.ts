import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/*
 * Media for the tool tests, made at run time with ffmpeg's lavfi test sources; no media file is
 * committed.
 */

/**
 * Makes `sources/<name>` in the project with ffmpeg from lavfi inputs and a filter graph that
 * ends in `[v]`, plus the lavfi `audio` source (a 440 Hz tone of `seconds` by default); returns
 * its project path.
 */
export function makeSource(
  project: string,
  name: string,
  seconds: number,
  inputs: string[],
  graph: string,
  audio = `sine=frequency=440:duration=${seconds}`,
): string {
  const path = `sources/${name}`;
  const lavfi = inputs.flatMap((source) => ['-f', 'lavfi', '-i', source]);
  execFileSync('ffmpeg', [
    '-v',
    'error',
    ...lavfi,
    '-f',
    'lavfi',
    '-i',
    audio,
    '-filter_complex',
    graph,
    '-map',
    '[v]',
    '-map',
    `${inputs.length}:a`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    join(project, path),
  ]);
  return path;
}

/**
 * A 16:9 talk stand-in: `seconds` of the moving test pattern at 1280x720, 30 fps, with a tone.
 */
export function talk(project: string, seconds = 8): string {
  return makeSource(
    project,
    'talk.mp4',
    seconds,
    [`testsrc2=duration=${seconds}:size=1280x720:rate=30`],
    '[0:v]null[v]',
  );
}

/**
 * What ffprobe reports of a file's format and streams.
 */
export interface Probe {
  format: { duration: string };
  streams: {
    codec_type: string;
    codec_name: string;
    width?: number;
    height?: number;
    sample_rate?: string;
    avg_frame_rate?: string;
    duration?: string;
  }[];
}

/**
 * Runs ffprobe on a file of the project.
 */
export function ffprobe(project: string, path: string): Probe {
  return JSON.parse(
    execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', join(project, path)],
      { encoding: 'utf8' },
    ),
  ) as Probe;
}

/**
 * Writes the video encoder cache of this machine into a studio home, so the tools take `h264`
 * (null: none) as the machine's hardware H.264 encoder and `prores` as its hardware ProRes
 * encoder, with no hardware decode, without a real test encode.
 */
export function seedMachineEncoder(
  home: string,
  h264: string | null,
  prores: string | null = null,
): void {
  const version = execFileSync('ffmpeg', ['-hide_banner', '-version'], { encoding: 'utf8' });
  mkdirSync(join(home, 'cache'), { recursive: true });
  writeFileSync(
    join(home, 'cache', 'video-encoders.json'),
    JSON.stringify({
      ffmpeg: version.split('\n')[0]?.trim(),
      platform: process.platform,
      arch: process.arch,
      checked_at: '2026-12-03T00:00:00.000Z',
      h264,
      hevc: null,
      prores,
      tried: [],
      decode: { hwaccel: null, codecs: [], filters: [], tried: [] },
    }),
  );
}
