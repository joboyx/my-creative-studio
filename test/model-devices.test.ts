import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pickDevice } from '../src/core/devices.js';
import { ToolFailure } from '../src/core/tools/contract.js';
import { engineSettings, toolDevice } from '../src/tools/engine.js';
import { IMAGE_DEVICES } from '../src/tools/image/python.js';
import { subjectFile } from '../src/tools/subject-path.js';
import { SPEECH_DEVICES, SPEECH_MLX_PYTHON, speechPython } from '../src/tools/transcribe.js';
import {
  REFRAME_DEVICES,
  type SubjectsRequest,
  makeSubjectsRunner,
} from '../src/tools/video-reframe.js';
import {
  VisionUnavailable,
  buildVisionHelper,
  readVisionLines,
  runVisionHelper,
} from '../src/tools/vision-subjects.js';
import { visionHelperFile } from '../src/core/vision-helper.js';
import { SLOW } from './slow.js';
import { makeTempDir, removeTempDir } from './temp-dir.js';

let dir: string;

beforeEach(() => {
  dir = makeTempDir('mycs-devices-');
});

afterEach(() => {
  removeTempDir(dir);
});

describe('the device of a model tool', () => {
  it('picks the fastest device the tool has a path for', () => {
    expect(pickDevice(['cuda', 'mps', 'cpu'], 'auto', SPEECH_DEVICES)).toEqual({ device: 'cuda' });
    expect(pickDevice(['mps', 'cpu'], 'auto', SPEECH_DEVICES)).toEqual({ device: 'mps' });
    expect(pickDevice(['cuda', 'cpu'], 'auto', IMAGE_DEVICES)).toEqual({ device: 'cpu' });
    expect(pickDevice(['mps', 'cpu'], 'auto', REFRAME_DEVICES)).toEqual({ device: 'mps' });
    expect(pickDevice(['cpu'], 'auto', REFRAME_DEVICES)).toEqual({ device: 'cpu' });
  });

  it('runs an asked device the tool has no path for on the CPU, with the reason', () => {
    expect(pickDevice(['cuda', 'cpu'], 'cuda', IMAGE_DEVICES)).toEqual({
      device: 'cpu',
      reason: 'this tool has no cuda path',
    });
    expect(pickDevice(['cpu'], 'mps', IMAGE_DEVICES)).toEqual({
      device: 'cpu',
      reason: 'no mps device on this machine',
    });
  });

  it('refuses a device input that is not a device', () => {
    expect(() =>
      toolDevice({ values: { device: 'gpu' } }, 'image.cutout', ['cpu'], IMAGE_DEVICES),
    ).toThrow(
      new ToolFailure('image.cutout has no device "gpu"', 'use one of: auto, cuda, mps, cpu'),
    );
  });

  it('records the backend and device, and the note from the helper before the pick', () => {
    expect(
      engineSettings({ backend: 'mlx-whisper', device: 'mps', model: 'small' }, undefined),
    ).toEqual({ backend: 'mlx-whisper', device: 'mps', model: 'small' });
    expect(
      engineSettings(
        { backend: 'onnxruntime-cpu', device: 'cpu', reason: 'Core ML cannot build u2net' },
        'no cuda device on this machine',
      ),
    ).toEqual({
      backend: 'onnxruntime-cpu',
      device: 'cpu',
      device_note: 'Core ML cannot build u2net',
    });
    expect(
      engineSettings({ backend: 'opencv', device: 'cpu' }, 'this tool has no cuda path'),
    ).toEqual({ backend: 'opencv', device: 'cpu', device_note: 'this tool has no cuda path' });
  });

  it('runs speech on the Apple GPU in the MLX environment and elsewhere in faster-whisper', () => {
    expect(speechPython('mps')).toBe(SPEECH_MLX_PYTHON);
    expect(speechPython('mps').packages).toContain('mlx-whisper==0.4.3');
    expect(speechPython('cuda').packages).toEqual(['faster-whisper==1.2.1', 'av==18.1.1']);
    expect(speechPython('cpu').packages).toEqual(['faster-whisper==1.2.1', 'av==18.1.1']);
  });
});

const VIDEO = '{"type":"video","width":1920,"height":1080,"fps":25,"duration_s":2}';
const FACE = '{"kind":"face","x":800,"y":200,"w":240,"h":300,"score":0.98}';

describe('the Apple Vision helper protocol', () => {
  it('reads the video line, one line per sample and the done line into a subjects file', () => {
    const text = [
      VIDEO,
      `{"type":"sample","t":0,"subjects":[${FACE}]}`,
      '{"type":"sample","t":0.25,"subjects":[]}',
      '{"type":"done","samples":2}',
      '',
    ].join('\n');

    expect(readVisionLines(text)).toEqual({
      width: 1920,
      height: 1080,
      fps: 25,
      duration_s: 2,
      samples: [
        { t: 0, subjects: [{ kind: 'face', x: 800, y: 200, w: 240, h: 300, score: 0.98 }] },
        { t: 0.25, subjects: [] },
      ],
    });
  });

  it.each([
    { case: 'no output', text: '', error: 'the Vision helper stopped before its video line' },
    {
      case: 'no done line',
      text: `${VIDEO}\n{"type":"sample","t":0,"subjects":[]}`,
      error: 'the Vision helper wrote no valid done line',
    },
    {
      case: 'a missing sample',
      text: `${VIDEO}\n{"type":"done","samples":1}`,
      error: 'the Vision helper counted 1 samples but wrote 0',
    },
    {
      case: 'a subject kind it does not know',
      text: `${VIDEO}\n{"type":"sample","t":0,"subjects":[{"kind":"cat","x":0,"y":0,"w":1,"h":1,"score":1}]}\n{"type":"done","samples":1}`,
      error: 'the Vision helper wrote no valid sample line',
    },
    {
      case: 'a line that is not JSON',
      text: `${VIDEO}\nnot json\n{"type":"done","samples":1}`,
      error: 'the Vision helper wrote a sample line that is not JSON',
    },
  ])('fails over to OpenCV on $case', ({ text, error }) => {
    expect(() => readVisionLines(text)).toThrow(new VisionUnavailable(error));
  });
});

/*
 * Fake helper binaries are shell scripts, so these run where /bin/sh does (not Windows).
 */
describe.skipIf(process.platform === 'win32')('the compiled Vision helper', SLOW, () => {
  /**
   * Writes an executable shell script and returns its path.
   */
  function script(name: string, body: string): string {
    const file = join(dir, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return file;
  }

  it('runs the binary with the video and rate and writes its subjects', async () => {
    const binary = script(
      'vision',
      `echo "$@" > "${join(dir, 'args')}"\n` +
        `echo '${VIDEO}'\necho '{"type":"sample","t":0,"subjects":[${FACE}]}'\necho '{"type":"done","samples":1}'`,
    );
    const out = join(dir, 'subjects.json');

    await runVisionHelper(binary, '/videos/talk.mov', out, 4);

    expect(readFileSync(join(dir, 'args'), 'utf8').trim()).toBe('/videos/talk.mov --fps 4');
    expect(JSON.parse(readFileSync(out, 'utf8'))).toMatchObject({
      width: 1920,
      samples: [{ t: 0, subjects: [{ kind: 'face', x: 800 }] }],
    });
  });

  it('fails over with the last stderr line when the binary exits with an error', async () => {
    const binary = script('vision', 'echo "vision-subjects: cannot read talk.webm" >&2\nexit 1');

    await expect(
      runVisionHelper(binary, 'talk.webm', join(dir, 'subjects.json'), 4),
    ).rejects.toThrow(
      new VisionUnavailable(
        'the Vision helper failed (exit 1): vision-subjects: cannot read talk.webm',
      ),
    );
  });

  it('compiles once into the studio home and reuses the binary', async () => {
    const source = join(dir, 'vision-subjects.swift');
    writeFileSync(source, '// a Swift source\n');
    const log = join(dir, 'swiftc.log');
    // Like swiftc: writes the file after -o.
    const swiftc = script('swiftc', `echo "$@" >> "${log}"\necho binary > "$3"`);
    const home = join(dir, 'home');

    const first = await buildVisionHelper(home, source, swiftc);
    const second = await buildVisionHelper(home, source, swiftc);

    expect(first).toBe(visionHelperFile(home, source));
    expect(second).toBe(first);
    expect(readFileSync(first, 'utf8')).toBe('binary\n');
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([
      `-O -o ${first}.part-${process.pid} ${source}`,
    ]);
  });

  it('fails over when swiftc is missing or the compile fails, and caches nothing', async () => {
    const source = join(dir, 'vision-subjects.swift');
    writeFileSync(source, '// a Swift source\n');
    const home = join(dir, 'home');
    const broken = script('swiftc', 'echo "error: no such module Vision" >&2\nexit 1');

    await expect(buildVisionHelper(home, source, join(dir, 'missing-swiftc'))).rejects.toThrow(
      new VisionUnavailable('swiftc is not installed (xcode-select --install)'),
    );
    await expect(buildVisionHelper(home, source, broken)).rejects.toThrow(
      new VisionUnavailable('swiftc failed (exit 1): error: no such module Vision'),
    );
    expect(existsSync(visionHelperFile(home, source))).toBe(false);
  });
});

const hasSwiftc = process.platform === 'darwin' && spawnSync('swiftc', ['--version']).status === 0;

/*
 * The real helper on a Mac with swiftc: compiled from the shipped source, run on a 2 s test
 * pattern made with ffmpeg (no face or person in it, so each sample has the salient area only).
 */
describe.skipIf(!hasSwiftc)('the Apple Vision helper on this Mac', () => {
  it('compiles and finds the salient area of each sample', async () => {
    const video = join(dir, 'pattern.mp4');
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=2'],
      ...['-pix_fmt', 'yuv420p', video],
    ]);
    const out = join(dir, 'subjects.json');

    await runVisionHelper(await buildVisionHelper(join(dir, 'home')), video, out, 4);

    const subjects = subjectFile.parse(JSON.parse(readFileSync(out, 'utf8')));
    expect(subjects).toMatchObject({ width: 640, height: 360, fps: 25, duration_s: 2 });
    expect(subjects.samples.map((sample) => sample.t)).toEqual([
      0, 0.24, 0.48, 0.72, 0.96, 1.2, 1.44, 1.68, 1.92,
    ]);
    for (const sample of subjects.samples) {
      expect(sample.subjects.map((subject) => subject.kind)).toContain('salient');
    }
  }, 120_000);
});

describe('the subject finder paths', () => {
  const request: SubjectsRequest = {
    video: '/videos/talk.mov',
    out: '/tmp/subjects.json',
    fps: 4,
    device: 'mps',
    home: '/home/studio',
  };

  it('uses Apple Vision on mps and OpenCV on the CPU', async () => {
    const ran: string[] = [];
    const runner = makeSubjectsRunner({
      vision: async () => void ran.push('vision'),
      opencv: async () => void ran.push('opencv'),
    });

    expect(await runner(request)).toEqual({ backend: 'apple-vision', device: 'mps' });
    expect(await runner({ ...request, device: 'cpu' })).toEqual({
      backend: 'opencv',
      device: 'cpu',
    });
    expect(ran).toEqual(['vision', 'opencv']);
  });

  it('falls back to OpenCV with the reason when Vision cannot run', async () => {
    const runner = makeSubjectsRunner({
      vision: async () => {
        throw new VisionUnavailable('swiftc is not installed (xcode-select --install)');
      },
      opencv: async () => undefined,
    });

    expect(await runner(request)).toEqual({
      backend: 'opencv',
      device: 'cpu',
      reason: 'swiftc is not installed (xcode-select --install)',
    });
  });

  it('stops on any other error of the Vision path', async () => {
    const runner = makeSubjectsRunner({
      vision: async () => {
        throw new Error('disk full');
      },
      opencv: async () => undefined,
    });

    await expect(runner(request)).rejects.toThrow('disk full');
  });
});
