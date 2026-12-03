import { describe, expect, it } from 'vitest';
import { THEME_KEY, resolveTheme, setThemeChoice, themeChoice } from './theme.js';

describe('the theme choice', () => {
  it('is dark when nothing valid is stored', () => {
    expect(themeChoice(null)).toBe('dark');
    expect(themeChoice('sepia')).toBe('dark');
    expect(themeChoice('light')).toBe('light');
    expect(themeChoice('system')).toBe('system');
  });

  it('draws a fixed choice as is, and follows the system for system', () => {
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('marks the page dark on load with no stored choice, and stores a new choice', () => {
    expect(document.documentElement.dataset.theme).toBe('dark');
    setThemeChoice('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(window.localStorage.getItem(THEME_KEY)).toBe('light');
  });
});
