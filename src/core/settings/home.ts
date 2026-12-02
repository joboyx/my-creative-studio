import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

/**
 * The environment variable that sets the studio home folder.
 */
export const HOME_ENV = 'MY_CREATIVE_STUDIO_HOME';

/**
 * The facts `studioHome` reads. Each defaults to the running process, so a caller passes them
 * only to answer for another platform.
 */
export interface StudioHomeOptions {
  /**
   * The platform, as `process.platform` names it.
   */
  platform?: NodeJS.Platform;
  /**
   * The environment variables.
   */
  env?: NodeJS.ProcessEnv;
  /**
   * The user's home folder.
   */
  homedir?: string;
}

/**
 * Returns the studio home folder: the user's settings and drop-in folders. It is
 * `$MY_CREATIVE_STUDIO_HOME` when set, else `%APPDATA%\my-creative-studio` on Windows and
 * `~/.config/my-creative-studio` on macOS and Linux.
 */
export function studioHome(options: StudioHomeOptions = {}): string {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const home = options.homedir ?? homedir();
  const set = env[HOME_ENV];
  if (set) return set;
  if (platform === 'win32') {
    return win32.join(
      env['APPDATA'] ?? win32.join(home, 'AppData', 'Roaming'),
      'my-creative-studio',
    );
  }
  return posix.join(home, '.config', 'my-creative-studio');
}
