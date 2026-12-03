import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Device } from '../../core/devices.js';
import { findInstalledFile } from '../../core/installed-file.js';
import { ToolFailure } from '../../core/tools/contract.js';
import { type EngineUsed, readEngine } from '../engine.js';
import { type UvPython, runHelper, uvArgs, uvMissing } from '../helper.js';

/**
 * The pinned Python packages and Python version of the local image helper
 * (`python/image_tools.py`). uv caches them, so only the first run downloads them; both commands
 * share one environment. The onnxruntime wheel for Apple silicon has the Core ML provider.
 */
export const IMAGE_PYTHON: UvPython = {
  python: '3.12',
  packages: ['rembg==2.0.88', 'onnxruntime==1.32.0', 'pillow==13.0.0', 'numpy==2.5.5'],
};

/**
 * The devices the local image tools have a path for: Core ML on Apple silicon (`mps`), and the
 * CPU.
 */
export const IMAGE_DEVICES: readonly Device[] = ['mps', 'cpu'];

/**
 * One request to the local image helper: remove the background (`cutout`, with the rembg model)
 * or make the image larger (`upscale`, by 2 or 4), on a device (the helper falls back to the
 * CPU when Core ML cannot build the model).
 */
export type ImageRequest = { image: string; out: string; modelsDir: string; device: Device } & (
  { command: 'cutout'; model: string } | { command: 'upscale'; scale: 2 | 4 }
);

/**
 * Runs the local image helper: it writes a PNG to `request.out` and returns what it ran on, or
 * throws. The shipped runner starts `python/image_tools.py` through uv; the test bundle passes a
 * fake one.
 */
export type ImageRunner = (request: ImageRequest) => Promise<EngineUsed>;

/**
 * The folder of the downloaded image models in the studio home: one download serves every
 * project on the machine.
 */
export function imageModelsDir(home: string): string {
  return join(home, 'cache', 'image-models');
}

/**
 * The shipped runner: `uv run --no-project --python 3.12 --with rembg==… python
 * python/image_tools.py <command> … --device <device>`. The helper's output (the model download
 * notice, uv's install lines) goes to the CLI's stderr, so stdout keeps only the contract line. A
 * missing uv is a ToolFailure with the install hint.
 */
export const uvImageRunner: ImageRunner = async (request) => {
  const script = findInstalledFile(import.meta.url, join('python', 'image_tools.py'));
  const engineFile = `${request.out}.engine.json`;
  const args = [
    request.command,
    request.image,
    '--out',
    request.out,
    '--models-dir',
    request.modelsDir,
    '--engine-out',
    engineFile,
    '--device',
    request.device,
    ...(request.command === 'cutout'
      ? ['--model', request.model]
      : ['--scale', String(request.scale)]),
  ];
  await runHelper('uv', uvArgs(IMAGE_PYTHON, script, args), {
    missing: () => uvMissing(`image.${request.command} runs its Python helper through uv`),
    failed: (code, last) =>
      new ToolFailure(
        `image.${request.command} failed (exit ${String(code)}): ${last}`,
        'the lines above on stderr show the full error',
      ),
  });
  const used = readEngine(engineFile, `the image.${request.command} helper`);
  rmSync(engineFile);
  return used;
};
