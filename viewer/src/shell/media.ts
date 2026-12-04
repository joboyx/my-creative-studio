/**
 * Starts a player: a media element, or the review room's live motion preview, whose `play()`
 * returns nothing. The promise of a media element's `play()` rejects with an AbortError when a
 * `pause()` (or a new source) stops the load before playback starts: the user paused, so the stop
 * is the outcome they asked for and nothing is left to report. Any other rejection, such as a
 * source the browser cannot play, still reaches the page as an error.
 */
export function play(player: { play: () => Promise<void> | void }): void {
  Promise.resolve(player.play()).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    throw error;
  });
}
