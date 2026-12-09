/**
 * The URL of a project file for a video, an image or an audio element, such as
 * `<OffthreadVideo src={projectFile('assets/source/as_….mp4')} />`. Pass the path of an asset
 * record (bring a file in with `mycs asset add` first). The studio sets where the files are
 * served: the studio page server in the live preview, a local server during `motion.render`.
 * Media never goes into the bundle, so a preview stays small.
 *
 * Sound with cuts or muted words: bake it into one WAV first (`mycs run audio.mix` with
 * `segments` and `mutes`, `mycs craft show techniques/mixing-and-ducking`) and play that file at
 * volume 1: `<Audio src={projectFile(props.sound)} />`. Never animate `<Audio volume>` for a fade
 * or a mute: Remotion sets it once per frame, so a fade steps and a mute starts up to a frame late.
 */
export function projectFile(path: string): string {
  const base = process.env.MYCS_MEDIA_BASE ?? '/media/';
  return base + path.split('/').map(encodeURIComponent).join('/');
}
