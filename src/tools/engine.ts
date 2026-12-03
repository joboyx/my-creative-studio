import { readFileSync } from 'node:fs';
import { z } from 'zod';
import {
  DEVICES,
  DEVICE_CHOICES,
  type Device,
  isDeviceChoice,
  pickDevice,
} from '../core/devices.js';
import { valid } from '../core/tools/assets.js';
import { ToolFailure, type ToolRunInput } from '../core/tools/contract.js';

/**
 * What a model helper reports it ran on: the backend (such as `mlx-whisper` or
 * `onnxruntime-coreml`), the device, the model, and why it did not use the device it was asked
 * for (a helper falls back to the CPU when the GPU path cannot load).
 */
export const engineUsed = z.object({
  backend: z.string().min(1),
  device: z.enum(DEVICES),
  model: z.string().min(1).optional(),
  reason: z.string().min(1).optional(),
});

/**
 * What a model helper reports it ran on (see `engineUsed`).
 */
export type EngineUsed = z.infer<typeof engineUsed>;

/**
 * Reads the engine file a helper wrote (`--engine-out`) and checks it.
 */
export function readEngine(file: string, what: string): EngineUsed {
  return valid(engineUsed, `engine report from ${what}`, JSON.parse(readFileSync(file, 'utf8')));
}

/**
 * The device a model tool runs on: its `device` input (`auto`, `cuda`, `mps` or `cpu`) against
 * the devices of the machine and the devices the tool has a path for. A value that is not a
 * device is a ToolFailure.
 */
export function toolDevice(
  input: Pick<ToolRunInput, 'values'>,
  tool: string,
  available: readonly Device[],
  supported: readonly Device[],
): { device: Device; reason?: string } {
  const wanted = String(input.values['device'] ?? 'auto');
  if (!isDeviceChoice(wanted)) {
    throw new ToolFailure(
      `${tool} has no device "${wanted}"`,
      `use one of: ${DEVICE_CHOICES.join(', ')}`,
    );
  }
  return pickDevice(available, wanted, supported);
}

/**
 * The asset settings of a model run: `backend`, `device`, `model` (when the helper names one)
 * and `device_note`, why the run did not use the device the tool picked or the user asked for.
 */
export function engineSettings(
  used: EngineUsed,
  pickReason: string | undefined,
): Record<string, string> {
  const note = used.reason ?? pickReason;
  return {
    backend: used.backend,
    device: used.device,
    ...(used.model === undefined ? {} : { model: used.model }),
    ...(note === undefined ? {} : { device_note: note }),
  };
}
