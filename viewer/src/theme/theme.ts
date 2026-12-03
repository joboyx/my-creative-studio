/*
 * The page theme: the user's choice (dark, light or system) kept in localStorage, applied as
 * `data-theme` on <html>. With no stored choice the page is dark. `main.tsx` imports this module
 * before it renders, so the first paint already has the theme; the tokens default to dark too,
 * so the page never flashes light before the script runs.
 */
import { useSyncExternalStore } from 'react';

/**
 * The theme the user picks: a fixed one, or the one the system asks for.
 */
export type ThemeChoice = 'dark' | 'light' | 'system';

/**
 * The theme the page draws.
 */
export type Theme = 'dark' | 'light';

/**
 * The localStorage key of the theme choice.
 */
export const THEME_KEY = 'mycs.theme';

/**
 * The choices in the order the palette and the top bar list them.
 */
export const THEME_CHOICES: readonly ThemeChoice[] = ['dark', 'light', 'system'];

/**
 * The name of each choice in the top bar and the palette.
 */
export const THEME_LABEL: Record<ThemeChoice, string> = {
  dark: 'Dark',
  light: 'Light',
  system: 'System',
};

const SYSTEM_DARK = '(prefers-color-scheme: dark)';

/**
 * The stored choice, or `dark` when nothing valid is stored.
 */
export function themeChoice(stored: string | null): ThemeChoice {
  return stored === 'light' || stored === 'system' || stored === 'dark' ? stored : 'dark';
}

/**
 * The theme a choice draws: `system` follows the system colour scheme.
 */
export function resolveTheme(choice: ThemeChoice, systemDark: boolean): Theme {
  if (choice === 'system') return systemDark ? 'dark' : 'light';
  return choice;
}

const listeners = new Set<() => void>();
let choice = themeChoice(window.localStorage.getItem(THEME_KEY));
const system = window.matchMedia(SYSTEM_DARK);

function apply(): void {
  document.documentElement.dataset.theme = resolveTheme(choice, system.matches);
  for (const listener of listeners) listener();
}

system.addEventListener('change', apply);
apply();

/**
 * Stores and applies a theme choice.
 */
export function setThemeChoice(next: ThemeChoice): void {
  choice = next;
  window.localStorage.setItem(THEME_KEY, next);
  apply();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The current theme choice; the component renders again when it changes.
 */
export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(subscribe, () => choice);
}
