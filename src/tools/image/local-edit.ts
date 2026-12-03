import { join } from 'node:path';
import { type Device, devicesHere } from '../../core/devices.js';
import { ToolFailure, type ToolRun } from '../../core/tools/contract.js';
import { engineSettings, toolDevice } from '../engine.js';
import { numberValue, sourceFile } from '../inputs.js';
import { alphaCheck, imageSize, notBlankCheck, readPixels, sizeCheck } from './pixels.js';
import { IMAGE_DEVICES, type ImageRunner, imageModelsDir } from './python.js';

/**
 * The rembg models `image.cutout` takes: `isnet-general-use` (any subject, the default), `u2net`
 * (the older general model), `u2net_human_seg` (people) and `birefnet-general-lite` (finer
 * edges, slower).
 */
export const CUTOUT_MODELS = [
  'isnet-general-use',
  'u2net',
  'u2net_human_seg',
  'birefnet-general-lite',
] as const;

/*
 * The longest side of the copy the checks read: enough for the statistics, small in memory.
 */
const CHECK_SIDE = 512;

/**
 * The source image of a local image tool, or a ToolFailure when the asset is not an image.
 */
function imageSource(input: Parameters<ToolRun>[0]): string {
  const source = input.assets['source'];
  if (source !== undefined && source.record.type !== 'image') {
    throw new ToolFailure(
      `${source.record.id} is ${source.record.type}, not an image`,
      'pass the asset_id of an image; frames.contact or an ffmpeg frame grab makes one from a video',
    );
  }
  return sourceFile(input);
}

/**
 * Makes `image.cutout` around a runner and the device list of the machine: removes the
 * background of an image (rembg, local; Core ML on Apple silicon) and measures `size` (the same
 * as the source), `alpha` (a subject and a removed background) and `not_blank`. The settings name
 * the backend and device used.
 */
export function makeCutout(
  runner: ImageRunner,
  devices: () => readonly Device[] = devicesHere,
): ToolRun {
  return async (input) => {
    const file = imageSource(input);
    const model = String(input.values['model']);
    if (!(CUTOUT_MODELS as readonly string[]).includes(model)) {
      throw new ToolFailure(
        `no cutout model "${model}"`,
        `use one of: ${CUTOUT_MODELS.join(', ')}`,
      );
    }
    const picked = toolDevice(input, 'image.cutout', devices(), IMAGE_DEVICES);
    const out = join(input.outDir, 'cutout.png');
    const before = await imageSize(file);
    const used = await runner({
      command: 'cutout',
      image: file,
      out,
      modelsDir: imageModelsDir(input.home),
      model,
      device: picked.device,
    });
    const made = await imageSize(out);
    const pixels = await readPixels(out, CHECK_SIDE);
    return {
      file: out,
      checks: [sizeCheck(made, before), alphaCheck(pixels), notBlankCheck(pixels)],
      settings: { ...engineSettings(used, picked.reason), model },
    };
  };
}

/**
 * Makes `image.upscale` around a runner and the device list of the machine: makes an image 2 or
 * 4 times as large (Real-ESRGAN, local; Core ML on Apple silicon) and measures `size` (the source
 * times the scale) and `not_blank`. The settings name the backend and device used.
 */
export function makeUpscale(
  runner: ImageRunner,
  devices: () => readonly Device[] = devicesHere,
): ToolRun {
  return async (input) => {
    const file = imageSource(input);
    const scale = numberValue(input, 'scale');
    if (scale !== 2 && scale !== 4) {
      throw new ToolFailure(`--scale ${scale} is not 2 or 4`, 'pass --scale 2 or --scale 4');
    }
    const picked = toolDevice(input, 'image.upscale', devices(), IMAGE_DEVICES);
    const before = await imageSize(file);
    const out = join(input.outDir, 'upscaled.png');
    const used = await runner({
      command: 'upscale',
      image: file,
      out,
      modelsDir: imageModelsDir(input.home),
      scale,
      device: picked.device,
    });
    const made = await imageSize(out);
    const pixels = await readPixels(out, CHECK_SIDE);
    return {
      file: out,
      checks: [
        sizeCheck(made, { width: before.width * scale, height: before.height * scale }),
        notBlankCheck(pixels),
      ],
      settings: { ...engineSettings(used, picked.reason), model: 'real-esrgan-general-x4v3' },
    };
  };
}
