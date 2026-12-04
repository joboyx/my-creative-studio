/**
 * Starts a media element. The promise of `play()` rejects with an AbortError when a `pause()`
 * (or a new source) stops the load before playback starts: the user paused, so the stop is the
 * outcome they asked for and nothing is left to report. Any other rejection, such as a source the
 * browser cannot play, still reaches the page as an error.
 */
export function play(media: HTMLMediaElement): void {
  media.play().catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    throw error;
  });
}
