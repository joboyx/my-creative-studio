/**
 * The kind of machine an install hint is for. `linux` is any system with no more specific hint.
 */
export type InstallTarget = 'macos' | 'windows' | 'debian' | 'linux';

/**
 * Picks the install hints for a platform. On Linux, `/etc/os-release` decides: an `ID` or
 * `ID_LIKE` of `debian` or `ubuntu` gets apt commands.
 */
export function installTarget(platform: NodeJS.Platform, osRelease: string | null): InstallTarget {
  if (platform === 'darwin') return 'macos';
  if (platform === 'win32') return 'windows';
  const ids = ['ID', 'ID_LIKE'].flatMap((key) => osReleaseValue(osRelease, key).split(' '));
  return ids.some((id) => id === 'debian' || id === 'ubuntu') ? 'debian' : 'linux';
}

function osReleaseValue(text: string | null, key: string): string {
  const match = text?.match(new RegExp(`^${key}=(.*)$`, 'm'));
  return match?.[1]?.trim().replace(/^["']|["']$/g, '') ?? '';
}
