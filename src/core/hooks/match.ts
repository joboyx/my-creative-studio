import type { StudioEvent } from '../schema/event.js';
import { ALL_EVENTS, type Settings } from '../settings/schema.js';

/**
 * The `warn` source prefix of a hook failure: `hook:<event type>`.
 */
export const HOOK_SOURCE_PREFIX = 'hook:';

/**
 * One hook to run for an event: the settings key that matched (an event type or `*`) and its
 * command.
 */
export interface MatchedHook {
  /**
   * The settings key that matched.
   */
  key: string;
  /**
   * The shell command to run.
   */
  command: string;
}

/**
 * Returns the hooks to run for one event: the hook for its exact type, then the `*` hook. A `warn`
 * about a hook failure matches no hook, so a failing hook cannot start a loop.
 */
export function matchHooks(hooks: Settings['hooks'], event: StudioEvent): MatchedHook[] {
  if (!hooks || isHookWarning(event)) return [];
  const matched: MatchedHook[] = [];
  for (const key of [event.type, ALL_EVENTS]) {
    const command = (hooks as Record<string, string | undefined>)[key];
    if (command) matched.push({ key, command });
  }
  return matched;
}

function isHookWarning(event: StudioEvent): boolean {
  if (event.type !== 'warn') return false;
  const source = (event.data as { source?: unknown }).source;
  return typeof source === 'string' && source.startsWith(HOOK_SOURCE_PREFIX);
}
