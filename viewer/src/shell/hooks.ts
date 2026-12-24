import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ActionResult } from '../data/api.js';
import { type Command, isTextField, matchCommand } from './commands.js';

/**
 * The media query of a touch screen with no hover, where no keyboard is likely: the page hides
 * its key caps and key hints there (the same query is in styles.css).
 */
export const TOUCH_ONLY = '(hover: none) and (pointer: coarse)';

/**
 * Tells whether a media query matches, and follows its changes.
 */
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', listener);
      return () => list.removeEventListener('change', listener);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

/**
 * A ref for an element, and true once that element has come near the screen, so a picture or a
 * sound loads only when it can be seen.
 */
export function useSeen<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (node === null || seen) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin: '200px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [seen]);
  return [ref, seen];
}

/**
 * A string kept in localStorage under a key; null when nothing is stored. Changing the key reads
 * the value stored under the new key.
 */
export function useStored(key: string | null): [string | null, (value: string) => void] {
  const read = (k: string | null) => (k === null ? null : window.localStorage.getItem(k));
  const [entry, setEntry] = useState(() => ({ key, value: read(key) }));
  // Re-read during render when the key changes, so the old key's value never shows.
  const current = entry.key === key ? entry : { key, value: read(key) };
  if (current !== entry) setEntry(current);
  const write = useCallback(
    (value: string) => {
      if (key === null) return;
      window.localStorage.setItem(key, value);
      setEntry({ key, value });
    },
    [key],
  );
  return [current.value, write];
}

/**
 * Runs the page commands from the keyboard: one listener applies the guards of `matchCommand`.
 */
export function useCommandKeys(commands: readonly Command[], singleKeys: boolean): void {
  const latest = useRef({ commands, singleKeys });
  useEffect(() => {
    latest.current = { commands, singleKeys };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const command = matchCommand(
        {
          key: event.key,
          code: event.code,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          altKey: event.altKey,
          repeat: event.repeat,
          isComposing: event.isComposing,
          keyCode: event.keyCode,
          inField: isTextField(event.target),
        },
        latest.current.commands,
        latest.current.singleKeys,
      );
      if (command === null) return;
      event.preventDefault();
      command.run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/**
 * A page action in flight and the message of its last refusal or error.
 */
export interface ActionState {
  /**
   * True while the request runs.
   */
  pending: boolean;
  /**
   * The refusal or error text of the last attempt, or null.
   */
  message: string | null;
  /**
   * Sends the failed request again, or null when the failure is not worth a retry (a refusal or
   * a bad request stays the same until something else changes).
   */
  retry: (() => void) | null;
  /**
   * Sends a request; its refusal or error shows in `message`. Resolves true when it was done.
   */
  send: (request: () => Promise<ActionResult>) => Promise<boolean>;
  /**
   * Clears the message.
   */
  clear: () => void;
}

type Request = () => Promise<ActionResult>;

/**
 * Sends page actions and keeps the message of the last refusal or error, so the page can show it
 * where the user acted, with a retry when the server was busy or out of reach.
 */
export function useAction(): ActionState {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<{ message: string; again: Request | null } | null>(null);
  const send = useCallback(async (request: Request) => {
    setPending(true);
    setFailed(null);
    let result: ActionResult;
    try {
      result = await request();
    } catch {
      // A network failure: the page shows it where the user acted, with a retry.
      result = {
        kind: 'error',
        message: 'Could not reach the studio server.',
        hint: 'Check that `mycs serve` runs, then try again.',
        retry: true,
      };
    } finally {
      setPending(false);
    }
    if (result.kind === 'done') return true;
    if (result.kind === 'refused') setFailed({ message: result.message, again: null });
    else {
      const message =
        result.hint === undefined ? result.message : `${result.message} ${result.hint}`;
      setFailed({ message, again: result.retry ? request : null });
    }
    return false;
  }, []);
  const clear = useCallback(() => setFailed(null), []);
  const again = failed?.again ?? null;
  return {
    pending,
    message: failed?.message ?? null,
    retry: again === null ? null : () => void send(again),
    send,
    clear,
  };
}
