import { spawnSync } from 'node:child_process';
import { statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  VT_GPU_DECODE,
  VT_SYSTEM_DECODE,
  machineEncoders,
  videoEncodeArgs,
} from '../../core/accel.js';
import { blenderCommand, blenderGpu, locateBlender } from '../../core/doctor/blender.js';
import { systemProbe } from '../../core/doctor/probe.js';
import { appendAsset } from '../../core/log.js';
import { hashFile } from '../../core/tools/assets.js';
import type { ToolRunOutput } from '../../core/tools/contract.js';
import { captionsBurn } from '../captions-burn.js';
import { captionsMake } from '../captions-make.js';
import { platformFile } from '../deliver-platform.js';
import { runMedia } from '../ffmpeg.js';
import { motionDir, motionStatus } from '../motion/cache.js';
import { motionRender } from '../motion/render.js';
import { platformPreset } from '../platforms.js';
import { videoAssemble } from '../video-assemble.js';
import { videoCut } from '../video-cut.js';
import { makeReframe } from '../video-reframe.js';
import type { BenchContext, BenchRow, Measured, RowResult } from './rows.js';

/**
 * The size of a file in bytes.
 */
function bytes(file: string): number {
  return statSync(file).size;
}

/**
 * The output of a tool run (a tool returns a refusal only from the delivery rules, which the
 * bench does not run).
 */
function output(result: Awaited<ReturnType<typeof videoCut>>): ToolRunOutput {
  if ('refused' in result) throw new Error(`the step was refused: ${result.message}`);
  return result;
}

/**
 * The encoder a tool output recorded, as the device of the row.
 */
function deviceOf(made: ToolRunOutput): string {
  const settings = made.settings ?? {};
  const decoder =
    settings['decoder'] === undefined ? '' : ` + ${String(settings['decoder'])} decode`;
  const frames = settings['frames'] === 'gpu' ? ', GPU frames' : '';
  return `${String(settings['encoder'] ?? 'unknown')}${decoder}${frames}`;
}

/**
 * Measures one tool on the GPU path, then on the CPU path, with the CPU output as the SSIM
 * reference of the GPU output.
 */
async function toolRow(
  context: BenchContext,
  step: (path: 'gpu' | 'cpu') => Promise<ToolRunOutput>,
): Promise<RowResult> {
  const gpu = await context.time(() => step('gpu'));
  const cpu = await context.time(() => step('cpu'));
  return {
    gpu: {
      seconds: gpu.seconds,
      bytes: bytes(gpu.value.file),
      ssim: await context.ssim(gpu.value.file, cpu.value.file),
      device: deviceOf(gpu.value),
    },
    cpu: { seconds: cpu.seconds, bytes: bytes(cpu.value.file), device: deviceOf(cpu.value) },
    note: 'SSIM of the GPU output against the CPU output',
  };
}

/**
 * Times one ffmpeg command.
 */
async function timed(
  context: BenchContext,
  args: string[],
  device: string,
  out?: string,
  reference?: string,
): Promise<Measured> {
  const { seconds } = await context.time(() => runMedia('ffmpeg', args));
  if (out === undefined) return { seconds, device };
  return {
    seconds,
    bytes: bytes(out),
    ...(reference === undefined ? {} : { ssim: await context.ssim(out, reference) }),
    device,
  };
}

/**
 * The hardware decode this machine passed, or undefined.
 */
function hardware(context: BenchContext) {
  return machineEncoders({ home: context.home });
}

const decode: BenchRow = {
  id: 'decode',
  label: 'Decode 1080p H.264',
  async run(context) {
    const found = hardware(context);
    const args = (extra: string[]) => [
      ...['-v', 'error', ...extra, '-i', context.samples.landscape],
      ...['-map', '0:v:0', '-f', 'null', '-'],
    ];
    return {
      gpu:
        found.decode.hwaccel === null
          ? null
          : await timed(context, args(VT_GPU_DECODE), 'videotoolbox, GPU frames'),
      cpu: await timed(context, args([]), 'software'),
      ...(found.decode.hwaccel === null ? { note: 'no hardware decoder passed its test' } : {}),
    };
  },
};

const analysisDecodeRow: BenchRow = {
  id: 'decode.analysis',
  label: 'Analysis pass (black, freeze)',
  async run(context) {
    const found = hardware(context);
    const args = (extra: string[]) => [
      ...['-hide_banner', '-nostats', ...extra, '-i', context.samples.vertical, '-map', '0:v:0'],
      ...['-vf', 'blackdetect=d=0.5:pix_th=0.1,freezedetect=n=-60dB:d=2', '-f', 'null', '-'],
    ];
    return {
      gpu:
        found.decode.hwaccel === null
          ? null
          : await timed(context, args(VT_SYSTEM_DECODE), 'videotoolbox, copied to system memory'),
      cpu: await timed(context, args([]), 'software'),
      note: 'the faster path becomes analysis_decode in the machine profile',
    };
  },
};

/**
 * A pure encode row: the landscape sample, decoded in software, encoded by `gpuEncoder` and by
 * the CPU encoder, each against the sample.
 */
function encodeRow(
  id: string,
  label: string,
  gpuEncoder: (found: ReturnType<typeof hardware>) => string | null,
  cpuArgs: string[],
  ext: string,
): BenchRow {
  return {
    id,
    label,
    async run(context) {
      const found = hardware(context);
      const encoder = gpuEncoder(found);
      const source = context.samples.landscape;
      const out = (path: string) => join(context.projectDir, 'work', `${id}-${path}${ext}`);
      const args = (codec: string[], file: string) => [
        ...['-v', 'error', '-y', '-i', source, '-map', '0:v:0', ...codec, file],
      ];
      const gpu =
        encoder === null
          ? null
          : await timed(
              context,
              args(videoEncodeArgs(encoder, { crf: 18 }).output, out('gpu')),
              encoder,
              out('gpu'),
              source,
            );
      const cpuEncoder = cpuArgs[cpuArgs.indexOf('-c:v') + 1] ?? 'software';
      return {
        gpu,
        cpu: await timed(context, args(cpuArgs, out('cpu')), cpuEncoder, out('cpu'), source),
        note: 'SSIM against the source sample',
      };
    },
  };
}

const encodeH264 = encodeRow(
  'encode.h264',
  'Encode H.264 (CRF 18 quality)',
  (found) => found.h264,
  videoEncodeArgs('libx264', { crf: 18 }).output,
  '.mp4',
);

const encodeHevc = encodeRow(
  'encode.hevc',
  'Encode HEVC',
  (found) => found.hevc,
  [
    '-c:v',
    'libx265',
    '-crf',
    '20',
    '-preset',
    'medium',
    '-pix_fmt',
    'yuv420p',
    '-x265-params',
    'log-level=error',
  ],
  '.mp4',
);

const encodeProres = encodeRow(
  'encode.prores',
  'Encode ProRes 422',
  (found) => found.prores,
  videoEncodeArgs('prores_ks', { crf: 18 }).output,
  '.mov',
);

/**
 * One `video.cut` of the whole landscape sample to 9:16 on one path.
 */
async function cutOnce(context: BenchContext, path: 'gpu' | 'cpu'): Promise<ToolRunOutput> {
  return output(
    await videoCut(
      context.input(
        context[path],
        { in: 0, out: context.seconds, aspect: '9:16', crop_x: 0.5 },
        { source: { file: context.samples.landscape } },
      ),
    ),
  );
}

const cut: BenchRow = {
  id: 'cut',
  label: 'video.cut (16:9 to 9:16)',
  run: (context) => toolRow(context, (path) => cutOnce(context, path)),
  job: (context) => cutOnce(context, 'gpu'),
};

/**
 * A made-up transcript of the vertical sample: one word every 0.4 s in lines of 6 words.
 */
function benchTranscript(seconds: number): object {
  const words = Array.from({ length: Math.floor(seconds / 0.4) }, (_, index) => ({
    start: index * 0.4,
    end: index * 0.4 + 0.35,
    word: ['studio', 'clips', 'with', 'word', 'highlight', 'captions'][index % 6] ?? 'word',
    prob: 0.99,
  }));
  const segments = [];
  for (let at = 0; at < words.length; at += 6) {
    const part = words.slice(at, at + 6);
    segments.push({
      start: part[0]?.start ?? 0,
      end: part.at(-1)?.end ?? 0,
      text: part.map((word) => word.word).join(' '),
      words: part,
    });
  }
  return { language: 'en', duration_s: seconds, segments };
}

const burn: BenchRow = {
  id: 'captions.burn',
  label: 'captions.burn (9:16 clip)',
  async run(context) {
    const transcript = join(context.projectDir, 'work', 'transcript.json');
    writeFileSync(transcript, JSON.stringify(benchTranscript(context.seconds)));
    const clip = { file: context.samples.vertical, id: 'as_00000000000000000000000001' };
    const plan = output(
      await captionsMake(
        context.input(
          context.gpu,
          { in: 0, out: context.seconds, position: 'bottom' },
          { clip, transcript: { file: transcript } },
        ),
      ),
    );
    return toolRow(context, async (path) =>
      output(
        await captionsBurn(
          context.input(
            context[path],
            { deliverable: 'bench' },
            { clip, plan: { file: plan.file } },
          ),
        ),
      ),
    );
  },
};

const deliver: BenchRow = {
  id: 'deliver',
  label: 'deliver.platform (Reels)',
  run: (context) =>
    toolRow(context, async (path) => {
      const preset = platformPreset('reels', context[path]);
      if (preset === undefined) throw new Error('no reels preset');
      return platformFile(
        context.input(context[path], {}, { source: { file: context.samples.vertical } }),
        preset,
        ['reels'],
        'bench',
        path === 'gpu' ? 'auto' : 'software',
        // The row measures the encode, also for a sample that meets the spec.
        false,
      );
    }),
};

const assemble: BenchRow = {
  id: 'assemble',
  label: 'video.assemble (2 clips, crossfade)',
  async run(context) {
    const half = context.seconds / 2;
    const record = appendAsset(context.projectDir, {
      path: 'sources/landscape.mp4',
      type: 'video',
      hash: hashFile(context.samples.landscape),
      parents: [],
      made: { tool: 'bench', deterministic: true },
      cost_usd: 0,
      rights: { source: null, licence: 'own', ai_made: false, people: [] },
    });
    const list = join(context.projectDir, 'work', 'edit-list.json');
    writeFileSync(
      list,
      JSON.stringify({
        size: { width: 1920, height: 1080 },
        fps: 30,
        clips: [
          { asset: record.id, in: 0, out: half },
          {
            asset: record.id,
            in: half,
            out: context.seconds,
            transition: { type: 'crossfade', duration: 0.5 },
          },
        ],
      }),
    );
    return toolRow(context, async (path) =>
      output(
        await videoAssemble(
          context.input(context[path], { deliverable: 'bench' }, { list: { file: list } }),
        ),
      ),
    );
  },
};

/**
 * The subject finder of the reframe row: a face that walks from the left third to the right
 * third of the landscape sample, so the crop pans. The real finder has its own row
 * (`tracking`, from `src/tools/bench-ml.ts`); this row measures the crop and the encode.
 */
const walkingFace = makeReframe(({ out }) => {
  const samples = Array.from({ length: 40 }, (_, index) => ({
    t: index / 4,
    subjects: [{ kind: 'face' as const, x: 560 + index * 20, y: 400, w: 200, h: 200, score: 0.9 }],
  }));
  writeFileSync(
    out,
    JSON.stringify({ width: 1920, height: 1080, fps: 30, duration_s: 10, samples }),
  );
  return Promise.resolve({ backend: 'bench-fixed-path', device: 'cpu' as const });
});

const reframe: BenchRow = {
  id: 'reframe',
  label: 'video.reframe (panning crop)',
  run: (context) =>
    toolRow(context, async (path) =>
      output(
        await walkingFace(
          context.input(
            context[path],
            { aspect: '9:16', smooth: 1, max_pan: 0.25 },
            { source: { file: context.samples.landscape } },
          ),
        ),
      ),
    ),
};

const remotion: BenchRow = {
  id: 'motion.render',
  label: 'motion.render (title card)',
  async run(context) {
    const status = motionStatus(motionDir());
    if (status.missing.render.length > 0) {
      return { skipped: 'Remotion is not installed (mycs motion install)' };
    }
    const code = context.scaffoldMotion(context.projectDir, 'bench');
    return toolRow(context, async (path) =>
      output(
        await motionRender(
          context.input(
            context[path],
            { code, composition: 'TitleCard', deliverable: 'bench' },
            {},
          ),
        ),
      ),
    );
  },
};

/**
 * The Python that Blender runs for the turntable row: the default cube, one turn in 120 frames at
 * 1080x1080 with Eevee, rendered to PNG frames in the output folder (argument after `--`).
 */
const TURNTABLE = [
  'import bpy, math, sys',
  'out = sys.argv[sys.argv.index("--") + 1]',
  'scene = bpy.context.scene',
  'scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items] else "BLENDER_EEVEE"',
  'scene.render.resolution_x = 1080',
  'scene.render.resolution_y = 1080',
  'scene.frame_start, scene.frame_end = 1, 120',
  'cube = bpy.data.objects["Cube"]',
  'cube.rotation_euler = (0, 0, 0)',
  'cube.keyframe_insert("rotation_euler", frame=1)',
  'cube.rotation_euler = (0, 0, 2 * math.pi)',
  'cube.keyframe_insert("rotation_euler", frame=121)',
  'scene.render.filepath = out + "/frame_"',
  'bpy.ops.render.render(animation=True)',
].join('\n');

const blender: BenchRow = {
  id: 'scene3d.turntable',
  label: 'Blender turntable (4 s at 1080x1080)',
  async run(context) {
    // Found the way the 3D tools and the doctor find it.
    const probe = systemProbe();
    const found = locateBlender(probe.run, probe.platform, probe.env, probe.homedir);
    if (found === undefined)
      return { skipped: 'Blender not found (mycs doctor shows how to install it)' };
    const out = join(context.projectDir, 'work', 'turntable');
    const gpu = blenderGpu(process.platform);
    const { seconds } = await context.time(async () => {
      const line = blenderCommand(found.path, [
        ...['--background', '--factory-startup', ...gpu.args],
        ...['--python-expr', TURNTABLE, '--', out],
      ]);
      const result = spawnSync(line.command, line.args, { encoding: 'utf8' });
      if (result.status !== 0) throw new Error(`Blender failed: ${result.stderr.slice(-500)}`);
    });
    return {
      gpu: { seconds, device: `Blender ${found.version}, ${gpu.text}` },
      cpu: null,
      note: 'Eevee renders on the GPU only; there is no CPU path to compare',
    };
  },
};

/**
 * The video rows of `mycs bench`, in the order of the pipeline.
 */
export const VIDEO_ROWS: readonly BenchRow[] = [
  decode,
  analysisDecodeRow,
  encodeH264,
  encodeHevc,
  encodeProres,
  cut,
  burn,
  deliver,
  assemble,
  reframe,
  remotion,
  blender,
];
