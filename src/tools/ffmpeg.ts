import { ToolFailure } from '../core/tools/contract.js';
import { spawnTool } from './children.js';

/**
 * What a finished ffmpeg or ffprobe run printed.
 */
export interface MediaRunResult {
  /**
   * Everything the command wrote to stdout.
   */
  stdout: string;
  /**
   * Everything the command wrote to stderr; ffmpeg writes its filter reports there.
   */
  stderr: string;
}

/**
 * Runs ffmpeg or ffprobe from PATH with no shell (see `spawnTool`: it stops with mycs) and waits
 * for it to end. Throws a ToolFailure
 * that points at `mycs doctor` when the binary is not installed, and one with the last lines of
 * stderr when it exits with an error.
 */
export async function runMedia(
  command: 'ffmpeg' | 'ffprobe',
  args: readonly string[],
): Promise<MediaRunResult> {
  const { stdout, stderr } = await runMediaBytes(command, args);
  return { stdout: stdout.toString('utf8'), stderr };
}

/**
 * Runs ffmpeg or ffprobe like `runMedia`, and returns stdout as bytes, for raw frame data.
 */
export function runMediaBytes(
  command: 'ffmpeg' | 'ffprobe',
  args: readonly string[],
): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawnTool(command, args);
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: string) => (stderr += chunk));
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        reject(
          new ToolFailure(
            `${command} is not installed or not on PATH`,
            'run mycs doctor: it shows how to install ffmpeg (with ffprobe) on this machine',
          ),
        );
      } else {
        reject(error);
      }
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout: Buffer.concat(chunks), stderr });
        return;
      }
      const tail = stderr.trim().split('\n').slice(-3).join(' ');
      reject(
        new ToolFailure(
          `${command} failed (exit ${String(code)}): ${tail}`,
          'check that the input asset is a media file ffmpeg can read (ffprobe <path>)',
        ),
      );
    });
  });
}

/**
 * The facts ffprobe reads from a media file.
 */
export interface MediaInfo {
  /**
   * The duration of the file in seconds (the container duration).
   */
  duration_s: number;
  /**
   * The first video stream, or undefined when the file has none.
   */
  video?: {
    codec: string;
    width: number;
    height: number;
    fps: number;
    bit_rate?: number;
    rotation?: number;
  };
  /**
   * The first audio stream, or undefined when the file has none.
   */
  audio?: { codec: string; sample_rate: number; bit_rate?: number };
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  sample_rate?: string;
  bit_rate?: string;
  side_data_list?: { rotation?: number }[];
}

/**
 * The average bit rate of a stream in bits per second, when the container records one.
 */
function bitRate(stream: ProbeStream): { bit_rate?: number } {
  const value = Number(stream.bit_rate);
  return Number.isFinite(value) && value > 0 ? { bit_rate: value } : {};
}

/**
 * Reads a frame rate such as `30000/1001`; `0/0` (no rate) gives NaN.
 */
function frameRate(rate: string | undefined): number {
  const [num, den] = (rate ?? '0/0').split('/').map(Number);
  return num !== undefined && den !== undefined && den !== 0 ? num / den : Number.NaN;
}

/**
 * Reads the duration, the first video stream and the first audio stream of a media file with
 * ffprobe.
 */
export async function probeMedia(file: string): Promise<MediaInfo> {
  const { stdout } = await runMedia('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,sample_rate,bit_rate:stream_side_data=rotation',
    '-of',
    'json',
    file,
  ]);
  const parsed = JSON.parse(stdout) as { format?: { duration?: string }; streams?: ProbeStream[] };
  const streams = parsed.streams ?? [];
  const video = streams.find((stream) => stream.codec_type === 'video');
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  const info: MediaInfo = { duration_s: Number(parsed.format?.duration ?? Number.NaN) };
  if (video !== undefined) {
    // avg_frame_rate is 0/0 for some streams; r_frame_rate is then the declared rate.
    const average = frameRate(video.avg_frame_rate);
    // A phone video carries its turn as side data; ffmpeg turns the frames when it decodes.
    const rotation = video.side_data_list?.find((data) => data.rotation !== undefined)?.rotation;
    info.video = {
      codec: video.codec_name ?? 'unknown',
      width: video.width ?? 0,
      height: video.height ?? 0,
      fps: Number.isFinite(average) ? average : frameRate(video.r_frame_rate),
      ...bitRate(video),
      ...(rotation === undefined || rotation === 0 ? {} : { rotation }),
    };
  }
  if (audio !== undefined) {
    info.audio = {
      codec: audio.codec_name ?? 'unknown',
      sample_rate: Number(audio.sample_rate),
      ...bitRate(audio),
    };
  }
  return info;
}

/**
 * A stretch of a media file that a detection filter found, in seconds.
 */
export interface Interval {
  /**
   * The start in seconds.
   */
  start: number;
  /**
   * The end in seconds.
   */
  end: number;
}

/**
 * Pairs start and end times in the order a filter logged them. A stretch that lasts to the end
 * of the file has no logged end (freezedetect does not log one), so it ends at `duration`.
 */
function pairIntervals(starts: number[], ends: number[], duration: number): Interval[] {
  return starts.map((start, index) => ({ start, end: ends[index] ?? duration }));
}

function numbers(text: string, pattern: RegExp): number[] {
  return [...text.matchAll(pattern)].map((match) => Number(match[1]));
}

/**
 * Reads the black stretches that the `blackdetect` filter logged.
 */
export function parseBlackdetect(log: string): Interval[] {
  return [...log.matchAll(/black_start:\s*(\S+)\s+black_end:\s*(\S+)/g)].map((match) => ({
    start: Number(match[1]),
    end: Number(match[2]),
  }));
}

/**
 * Reads the frozen stretches that the `freezedetect` filter logged.
 */
export function parseFreezedetect(log: string, duration: number): Interval[] {
  return pairIntervals(
    numbers(log, /freezedetect\.freeze_start:\s*(\S+)/g),
    numbers(log, /freezedetect\.freeze_end:\s*(\S+)/g),
    duration,
  );
}

/**
 * Reads the silent stretches that the `silencedetect` filter logged.
 */
export function parseSilencedetect(log: string, duration: number): Interval[] {
  return pairIntervals(
    numbers(log, /silence_start:\s*(\S+)/g),
    numbers(log, /silence_end:\s*(\S+)/g),
    duration,
  );
}

/**
 * Integrated loudness and true peak, as the `loudnorm` filter measured them on its input. A
 * value is the text `-inf` when the audio is digital silence.
 */
export interface Loudness {
  /**
   * The integrated loudness in LUFS.
   */
  integrated_lufs: number | string;
  /**
   * The true peak in dBTP.
   */
  true_peak_dbtp: number | string;
}

function loudnessValue(text: string): number | string {
  const value = Number(text);
  return Number.isFinite(value) ? value : text;
}

/**
 * Reads the JSON report that `loudnorm=print_format=json` logs at the end of a pass.
 */
export function parseLoudnorm(log: string): Loudness | undefined {
  const report = loudnormReport(log);
  if (report === undefined) return undefined;
  return {
    integrated_lufs: loudnessValue(report['input_i'] ?? ''),
    true_peak_dbtp: loudnessValue(report['input_tp'] ?? ''),
  };
}

/**
 * Reads the whole JSON report (all values as text, such as `input_i`, `input_thresh`,
 * `target_offset`) that `loudnorm=print_format=json` logs at the end of a pass, or undefined
 * when the log has none.
 */
export function loudnormReport(log: string): Record<string, string> | undefined {
  const at = log.lastIndexOf('Parsed_loudnorm');
  if (at === -1) return undefined;
  const start = log.indexOf('{', at);
  const end = log.indexOf('}', start);
  if (start === -1 || end === -1) return undefined;
  return JSON.parse(log.slice(start, end + 1)) as Record<string, string>;
}

/**
 * The settings of the detection filters of one analysis pass.
 */
export interface DetectSettings {
  /**
   * The shortest black stretch that counts, in seconds.
   */
  black_min_s: number;
  /**
   * The pixel level (0 to 1) below which a pixel counts as black.
   */
  black_pixel_threshold: number;
  /**
   * The shortest frozen stretch that counts, in seconds.
   */
  freeze_min_s: number;
  /**
   * The noise level in dB under which two frames count as the same.
   */
  freeze_noise_db: number;
  /**
   * The shortest silent stretch that counts, in seconds.
   */
  silence_min_s: number;
  /**
   * The level in dB under which audio counts as silent.
   */
  silence_noise_db: number;
}

/**
 * What one analysis pass found. A field is undefined when the file has no stream to measure it.
 */
export interface Analysis {
  /**
   * The black stretches.
   */
  black?: Interval[];
  /**
   * The frozen stretches.
   */
  frozen?: Interval[];
  /**
   * The silent stretches.
   */
  silence?: Interval[];
  /**
   * The loudness of the audio.
   */
  loudness?: Loudness;
}

/**
 * Decodes the file once and runs the detection filters on its first video and audio stream:
 * `blackdetect` and `freezedetect` on the video, `silencedetect` and `loudnorm` (measure only;
 * the output is discarded) on the audio. `decode` holds the decode options of the input (see
 * `analysisDecode`).
 */
export async function analyzeMedia(
  file: string,
  info: MediaInfo,
  detect: DetectSettings,
  decode: readonly string[] = [],
): Promise<Analysis> {
  const args = ['-hide_banner', '-nostats', ...decode, '-i', file];
  if (info.video !== undefined) {
    args.push(
      '-map',
      '0:v:0',
      '-vf',
      `blackdetect=d=${detect.black_min_s}:pix_th=${detect.black_pixel_threshold},` +
        `freezedetect=n=${detect.freeze_noise_db}dB:d=${detect.freeze_min_s}`,
    );
  }
  if (info.audio !== undefined) {
    args.push(
      '-map',
      '0:a:0',
      '-af',
      `silencedetect=n=${detect.silence_noise_db}dB:d=${detect.silence_min_s},` +
        'loudnorm=print_format=json',
    );
  }
  args.push('-f', 'null', '-');
  const { stderr } = await runMedia('ffmpeg', args);
  const analysis: Analysis = {};
  if (info.video !== undefined) {
    analysis.black = parseBlackdetect(stderr);
    analysis.frozen = parseFreezedetect(stderr, info.duration_s);
  }
  if (info.audio !== undefined) {
    analysis.silence = parseSilencedetect(stderr, info.duration_s);
    const loudness = parseLoudnorm(stderr);
    if (loudness !== undefined) analysis.loudness = loudness;
  }
  return analysis;
}
