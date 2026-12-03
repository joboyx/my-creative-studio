import type { Device } from '../../../src/core/devices.js';
import type { EngineUsed } from '../../../src/tools/engine.js';

/**
 * The environment variable that holds the devices of the fake machine, comma-separated, such as
 * `mps,cpu`; the CPU only when it is not set.
 */
export const FAKE_DEVICES_ENV = 'MYCS_FAKE_DEVICES';

/**
 * The environment variable that names a device whose path cannot start on the fake machine: the
 * fake model runners report a fall back to the CPU for it, as a real helper does.
 */
export const FAKE_UNAVAILABLE_ENV = 'MYCS_FAKE_UNAVAILABLE';

/**
 * The devices of the fake machine (see `FAKE_DEVICES_ENV`).
 */
export function fakeDevices(): Device[] {
  return (process.env[FAKE_DEVICES_ENV] ?? 'cpu').split(',') as Device[];
}

/**
 * What a fake model runner reports it ran on: `fake-<device>` on the asked device, or on the CPU
 * with a reason when that device is `MYCS_FAKE_UNAVAILABLE`.
 */
export function fakeEngine(device: Device, model?: string): EngineUsed {
  const withModel = model === undefined ? {} : { model };
  if (device !== 'cpu' && process.env[FAKE_UNAVAILABLE_ENV] === device) {
    return { backend: 'fake-cpu', device: 'cpu', ...withModel, reason: `no ${device} driver` };
  }
  return { backend: `fake-${device}`, device, ...withModel };
}
