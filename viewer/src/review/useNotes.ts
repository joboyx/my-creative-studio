import { postNote } from '../data/api.js';
import { type ActionState, TOUCH_ONLY, useAction, useMedia } from '../shell/hooks.js';
import { type Draft, round2 } from './model.js';

/**
 * Sends notes of the user: the action with its last failure, and a `send` that pins a text to an
 * asset. `onSent` hears the id of each note the server wrote, before its event reaches the page.
 */
export function useSendNote(
  run: string,
  onSent: (note: string) => void,
): { action: ActionState; send: (asset: string, text: string, pin: Draft) => Promise<boolean> } {
  const action = useAction();
  const send = (asset: string, text: string, pin: Draft) =>
    action.send(async () => {
      const result = await postNote(run, {
        asset,
        text,
        ...(pin.atS === undefined ? {} : { at_s: pin.atS }),
        ...(pin.endS === undefined ? {} : { end_s: round2(pin.endS) }),
        ...(pin.region === undefined ? {} : { region: pin.region }),
      });
      const event = (result.kind === 'done' ? result.event : null) as {
        data?: { note?: unknown };
      } | null;
      if (typeof event?.data?.note === 'string') onSent(event.data.note);
      return result;
    });
  return { action, send };
}

/**
 * The words of the note form.
 */
export interface ComposerWords {
  /**
   * The heading.
   */
  title: string;
  /**
   * The accessible name of the text field.
   */
  label: string;
  /**
   * What the empty field says.
   */
  placeholder: string;
  /**
   * The send button.
   */
  send: string;
}

/**
 * The words of the note form in the review room.
 */
export function usePinWords(): ComposerWords {
  const touchOnly = useMedia(TOUCH_ONLY);
  return {
    title: 'New note',
    label: 'Note for the agent',
    placeholder: touchOnly
      ? 'What should change here?'
      : 'What should change here? Ctrl+Enter pins it.',
    send: 'Pin note',
  };
}
