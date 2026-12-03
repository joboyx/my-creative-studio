import { join } from 'node:path';
import { findInstalledFile } from '../../core/installed-file.js';
import { ToolFailure } from '../../core/tools/contract.js';
import { spawnTool } from '../children.js';

/**
 * The pinned Python packages and Python version of the local image helper
 * (`python/image_tools.py`). uv caches them, so only the first run downloads them; both commands
 * share one environment.
 */
export const IMAGE_PYTHON = {
  python: '3.12',
  packages: ['rembg==2.0.88', 'onnxruntime==1.32.0', 'pillow==13.0.0', 'numpy==2.5.5'],
} as const;

/**
 * One request to the local image helper: remove the background (`cutout`, with the rembg model)
 * or make the image larger (`upscale`, by 2 or 4).
 */
export type ImageRequest =
  | { command: 'cutout'; image: string; out: string; modelsDir: string; model: string }
  | { command: 'upscale'; image: string; out: string; modelsDir: string; scale: 2 | 4 };

/**
 * Runs the local image helper: it writes a PNG to `request.out`, or throws. The shipped runner
 * starts `python/image_tools.py` through uv; the test bundle passes a fake one.
 */
export type ImageRunner = (request: ImageRequest) => Promise<void>;

/**
 * The folder of the downloaded image models in the studio home: one download serves every
 * project on the machine.
 */
export function imageModelsDir(home: string): string {
  return join(home, 'cache', 'image-models');
}

/**
 * The shipped runner: `uv run --no-project --python 3.12 --with rembg==… python
 * python/image_tools.py <command> …`, on the CPU. The helper's output (the model download
 * notice, uv's install lines) goes to the CLI's stderr, so stdout keeps only the contract line. A
 * missing uv is a ToolFailure with the install hint.
 */
export const uvImageRunner: ImageRunner = async (request) => {
  const script = findInstalledFile(import.meta.url, join('python', 'image_tools.py'));
  const args = [
    'run',
    '--no-project',
    '--python',
    IMAGE_PYTHON.python,
    ...IMAGE_PYTHON.packages.flatMap((pkg) => ['--with', pkg]),
    'python',
    script,
    request.command,
    request.image,
    '--out',
    request.out,
    '--models-dir',
    request.modelsDir,
    ...(request.command === 'cutout'
      ? ['--model', request.model]
      : ['--scale', String(request.scale)]),
  ];
  await new Promise<void>((resolve, reject) => {
    const child = spawnTool('uv', args);
    child.stdout.pipe(process.stderr, { end: false });
    let tail = '';
    child.stderr.on('data', (chunk: Buffer) => {
      process.stderr.write(chunk);
      tail = (tail + chunk.toString('utf8')).slice(-4000);
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      reject(
        error.code === 'ENOENT'
          ? new ToolFailure(
              `uv is not installed: image.${request.command} runs its Python helper through uv`,
              'install uv (https://docs.astral.sh/uv/getting-started/installation/); mycs doctor prints the install command for this machine',
            )
          : error,
      );
    });
    child.on('close', (code) => {
      if (code === 0) resolve();
      else {
        const last = tail.trim().split('\n').at(-1) ?? '';
        reject(
          new ToolFailure(
            `image.${request.command} failed (exit ${String(code)}): ${last}`,
            'the lines above on stderr show the full error',
          ),
        );
      }
    });
  });
};
