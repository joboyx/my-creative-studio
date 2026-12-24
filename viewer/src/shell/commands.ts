/**
 * A key that runs a command: a letter (`j`), `Escape`, or the palette chord `mod+k` (Cmd on a Mac,
 * Ctrl elsewhere).
 */
export type CommandKey = string;

/**
 * The stored choice (`on` or `off`) of single-key shortcuts, shared by every page.
 */
export const SINGLE_KEYS = 'mycs:single-keys';

/**
 * True on a Mac, iPhone or iPad, where the palette chord is Cmd K.
 */
export const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);

/**
 * One named action of the page. The palette lists every command; a key is only a shortcut to it.
 */
export interface Command {
  /**
   * A stable id, for example `feed.next`.
   */
  id: string;
  /**
   * The palette group.
   */
  group:
    'Commands' | 'Gate' | 'Pages' | 'Now' | 'Results' | 'Review' | 'Library' | 'Stages' | 'Runs';
  /**
   * The title the palette shows.
   */
  title: string;
  /**
   * The shortcut, if the command has one.
   */
  key?: CommandKey;
  /**
   * True for a move key that may repeat while held; an action key fires once per press.
   */
  repeats?: boolean;
  /**
   * Why the command cannot run now, or undefined when it can. The palette still lists it.
   */
  unavailable?: string;
  /**
   * Runs the command.
   */
  run: () => void;
}

/**
 * The parts of a keydown event the key matcher reads.
 */
export interface KeyPress {
  /**
   * The character or key name (`KeyboardEvent.key`).
   */
  key: string;
  /**
   * The physical key (`KeyboardEvent.code`), for example `KeyJ`.
   */
  code: string;
  /**
   * True with Cmd held.
   */
  metaKey: boolean;
  /**
   * True with Ctrl held.
   */
  ctrlKey: boolean;
  /**
   * True with Alt or Option held.
   */
  altKey: boolean;
  /**
   * True for the repeats of a held key.
   */
  repeat: boolean;
  /**
   * True during IME composition.
   */
  isComposing: boolean;
  /**
   * The legacy key code; 229 marks a key that ends an IME composition in Safari.
   */
  keyCode: number;
  /**
   * True when focus is in a text field (input, textarea, select or contenteditable).
   */
  inField: boolean;
}

/**
 * Finds the command a key press runs, or null. The guards: nothing fires during IME composition;
 * the palette chord matches Cmd or Ctrl with K and no other modifier; a single key does not fire
 * with Cmd, Ctrl or Alt held, in a text field, on a held repeat (unless it is a move key), or,
 * for a character key, when the user turned single keys off. A letter matches by character, with the physical key as
 * a fallback for non-Latin layouts.
 */
export function matchCommand(
  press: KeyPress,
  commands: readonly Command[],
  singleKeys: boolean,
): Command | null {
  if (press.isComposing || press.keyCode === 229) return null;
  const mod = press.metaKey || press.ctrlKey;
  const letter = press.key.length === 1 ? press.key.toLowerCase() : press.key;
  const physical = /^Key([A-Z])$/.exec(press.code)?.[1]?.toLowerCase();
  if (mod) {
    if (press.altKey || (press.metaKey && press.ctrlKey)) return null;
    if (letter !== 'k' && physical !== 'k') return null;
    return available(commands.find((command) => command.key === 'mod+k'));
  }
  if (press.altKey || press.inField) return null;
  // Turning single keys off (WCAG 2.1.4) leaves Esc and the palette chord working.
  if (!singleKeys && letter.length === 1) return null;
  const command = commands.find(
    (candidate) =>
      candidate.key !== undefined &&
      candidate.key !== 'mod+k' &&
      (candidate.key === letter || (letter.length === 1 && candidate.key === physical)),
  );
  if (command === undefined || (press.repeat && command.repeats !== true)) return null;
  return available(command);
}

function available(command: Command | undefined): Command | null {
  return command === undefined || command.unavailable !== undefined ? null : command;
}

/**
 * The key cap text of a command key.
 */
export function keyLabel(key: CommandKey, mac: boolean): string {
  if (key === 'mod+k') return mac ? '⌘K' : 'Ctrl K';
  if (key === 'Escape') return 'Esc';
  return key.toUpperCase();
}

/**
 * Tells whether a key event target is a text field, where page keys must not fire.
 */
export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (!(target instanceof HTMLInputElement)) return false;
  // A range input (the scrubber) or a button-like input takes no text.
  return !['range', 'checkbox', 'radio', 'button', 'submit'].includes(target.type);
}
