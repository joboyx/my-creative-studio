import { describe, expect, it } from 'vitest';
import { type Command, type KeyPress, matchCommand } from './commands.js';

const commands: Command[] = [
  { id: 'palette', group: 'Commands', title: 'Open the command palette', key: 'mod+k', run() {} },
  { id: 'feed.next', group: 'Commands', title: 'Next event', key: 'j', repeats: true, run() {} },
  { id: 'gate.answer', group: 'Gate', title: 'Answer the gate', key: 'a', run() {} },
  {
    id: 'gate.notes',
    group: 'Gate',
    title: 'Send notes',
    key: 'n',
    unavailable: 'No gate is open',
    run() {},
  },
  { id: 'close', group: 'Commands', title: 'Close', key: 'Escape', run() {} },
];

function press(overrides: Partial<KeyPress>): KeyPress {
  return {
    key: 'a',
    code: 'KeyA',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    repeat: false,
    isComposing: false,
    keyCode: 65,
    inField: false,
    ...overrides,
  };
}

const match = (overrides: Partial<KeyPress>, singleKeys = true): string | undefined =>
  matchCommand(press(overrides), commands, singleKeys)?.id;

describe('key matching', () => {
  it('runs the command of a single key, by character or with Shift', () => {
    expect(match({ key: 'a' })).toBe('gate.answer');
    expect(match({ key: 'A' })).toBe('gate.answer');
    expect(match({ key: 'Escape', code: 'Escape' })).toBe('close');
  });

  it('opens the palette with Cmd+K or Ctrl+K only', () => {
    expect(match({ key: 'k', code: 'KeyK', metaKey: true })).toBe('palette');
    expect(match({ key: 'k', code: 'KeyK', ctrlKey: true })).toBe('palette');
    expect(match({ key: 'k', code: 'KeyK', ctrlKey: true, altKey: true })).toBeUndefined();
  });

  it('does not fire a single key with Cmd, Ctrl or Alt held', () => {
    expect(match({ key: 'a', metaKey: true })).toBeUndefined();
    expect(match({ key: 'a', ctrlKey: true })).toBeUndefined();
    expect(match({ key: 'å', altKey: true })).toBeUndefined();
  });

  it('does not fire while focus is in a text field or during IME composition', () => {
    expect(match({ key: 'a', inField: true })).toBeUndefined();
    expect(match({ key: 'Escape', code: 'Escape', inField: true })).toBeUndefined();
    expect(match({ key: 'a', isComposing: true })).toBeUndefined();
    expect(match({ key: 'a', keyCode: 229 })).toBeUndefined();
  });

  it('fires an action key once per press, but lets a move key repeat', () => {
    expect(match({ key: 'a', repeat: true })).toBeUndefined();
    expect(match({ key: 'j', code: 'KeyJ', repeat: true })).toBe('feed.next');
  });

  it('matches a letter by its physical key on a non-Latin layout', () => {
    expect(match({ key: 'ф', code: 'KeyA' })).toBe('gate.answer');
  });

  it('skips a command that is not available now', () => {
    expect(match({ key: 'n', code: 'KeyN' })).toBeUndefined();
  });

  it('turns single character keys off, but keeps Esc and the palette chord', () => {
    expect(match({ key: 'a' }, false)).toBeUndefined();
    expect(match({ key: 'Escape', code: 'Escape' }, false)).toBe('close');
    expect(match({ key: 'k', code: 'KeyK', metaKey: true }, false)).toBe('palette');
  });
});
