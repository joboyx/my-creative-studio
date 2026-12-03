/**
 * The torch devices the Python tools can run a model on, fastest first: an NVIDIA GPU (`cuda`),
 * an Apple Silicon GPU (`mps`), then the CPU, which every machine has.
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
 * The device a tool asks torch for: with `auto` the fastest of `available`; an asked GPU the
 * machine does not have falls back to the CPU, with the reason.
 */
export function pickDevice(
  available: readonly Device[],
  wanted: (typeof DEVICE_CHOICES)[number],
): { device: Device; reason?: string } {
  if (wanted === 'auto')
    return { device: DEVICES.find((device) => available.includes(device)) ?? 'cpu' };
  if (available.includes(wanted)) return { device: wanted };
  return { device: 'cpu', reason: `no ${wanted} device on this machine` };
}

/**
 * The name of a device for a person.
 */
export const DEVICE_NAMES: Record<Device, string> = {
  cuda: 'NVIDIA GPU (cuda)',
  mps: 'Apple GPU (mps)',
  cpu: 'CPU',
};
