import { spawnSync } from 'node:child_process';

/**
 * The devices the model tools can run a model on, fastest first: an NVIDIA GPU (`cuda`), an
 * Apple Silicon GPU and Neural Engine (`mps`: torch MPS, MLX, Core ML or Apple Vision, by tool),
 * then the CPU, which every machine has.
 */
export const DEVICES = ['cuda', 'mps', 'cpu'] as const;

/**
 * A torch device.
 */
export type Device = (typeof DEVICES)[number];

/**
 * What the `--device` input of a model tool takes: `auto` (the fastest device found) or one
 * device.
 */
export const DEVICE_CHOICES = ['auto', ...DEVICES] as const;

/**
 * The facts of the machine that tell which devices it has.
 */
export interface DeviceFacts {
  /**
   * The platform, as `process.platform` names it.
   */
  platform: NodeJS.Platform;
  /**
   * The CPU architecture, as `process.arch` names it.
   */
  arch: string;
  /**
   * Runs a command found on PATH and returns its exit code (null when it did not start) and
   * stdout.
   */
  run(command: string, args: string[]): { code: number | null; stdout: string };
}

/**
 * The devices of a machine, fastest first: `cuda` when `nvidia-smi -L` lists a GPU, `mps` on a
 * Mac with Apple Silicon, and always `cpu`. Torch itself confirms the GPU when the tool runs.
 */
export function detectDevices(facts: DeviceFacts): Device[] {
  const found: Device[] = [];
  const nvidia = facts.run('nvidia-smi', ['-L']);
  if (nvidia.code === 0 && /^GPU \d/m.test(nvidia.stdout)) found.push('cuda');
  if (facts.platform === 'darwin' && facts.arch === 'arm64') found.push('mps');
  found.push('cpu');
  return found;
}

/**
 * The device a model tool runs on: with `auto` the fastest of `available` that the tool has a
 * path for (`supported`, every device by default); an asked GPU the machine does not have, or
 * that the tool has no path for, falls back to the CPU, with the reason.
 */
export function pickDevice(
  available: readonly Device[],
  wanted: (typeof DEVICE_CHOICES)[number],
  supported: readonly Device[] = DEVICES,
): { device: Device; reason?: string } {
  if (wanted === 'auto') {
    const fastest = DEVICES.find(
      (device) => available.includes(device) && supported.includes(device),
    );
    return { device: fastest ?? 'cpu' };
  }
  if (!available.includes(wanted)) {
    return { device: 'cpu', reason: `no ${wanted} device on this machine` };
  }
  if (!supported.includes(wanted)) {
    return { device: 'cpu', reason: `this tool has no ${wanted} path` };
  }
  return { device: wanted };
}

/**
 * True when a `--device` value is one of `DEVICE_CHOICES`.
 */
export function isDeviceChoice(value: string): value is (typeof DEVICE_CHOICES)[number] {
  return (DEVICE_CHOICES as readonly string[]).includes(value);
}

/*
 * The devices of the machine this process runs on, read once.
 */
let machineDevices: Device[] | undefined;

/**
 * The facts of the machine this process runs on: its platform and architecture, and a `run` that
 * starts a command with a 10 s time limit.
 */
export function hostFacts(): DeviceFacts {
  return {
    platform: process.platform,
    arch: process.arch,
    run(command, args) {
      const result = spawnSync(command, args, { encoding: 'utf8', timeout: 10_000 });
      return { code: result.status, stdout: result.stdout ?? '' };
    },
  };
}

/**
 * The devices of the machine this process runs on (see `detectDevices`), read once per process.
 */
export function devicesHere(): Device[] {
  machineDevices ??= detectDevices(hostFacts());
  return machineDevices;
}

/**
 * The name of a device for a person.
 */
export const DEVICE_NAMES: Record<Device, string> = {
  cuda: 'NVIDIA GPU (cuda)',
  mps: 'Apple GPU (mps)',
  cpu: 'CPU',
};
