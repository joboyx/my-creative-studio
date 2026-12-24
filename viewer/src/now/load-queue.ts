/**
 * How many tile videos read their file at the same time. A browser opens about six connections to
 * one address, and the event stream and the player need theirs.
 */
export const MOST_AT_ONCE = 3;

const waiting: (() => void)[] = [];
let running = 0;

/**
 * Starts a load when fewer than `MOST_AT_ONCE` run, else once another one is done, in the order
 * they asked. Returns the function that ends the load, or gives up its place; it may be called
 * more than once.
 */
export function queueLoad(start: () => void): () => void {
  let state: 'waiting' | 'running' | 'done' = 'waiting';
  const begin = () => {
    state = 'running';
    running += 1;
    start();
  };
  if (running < MOST_AT_ONCE) begin();
  else waiting.push(begin);
  return () => {
    if (state === 'waiting') waiting.splice(waiting.indexOf(begin), 1);
    else if (state === 'running') {
      running -= 1;
      waiting.shift()?.();
    }
    state = 'done';
  };
}
