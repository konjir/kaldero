import { browserHost, type Host } from './host.ts';

export type Theme = 'system' | 'light' | 'dark';

const KEY = 'theme';

/** The person's choice. A choice is the app's own setting, not their data, so it stays in the browser. */
export function storedTheme(): Theme {
  try {
    const stored = localStorage.getItem(KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  } catch {
    return 'system';
  }
}

/** Shows the theme. A shell calls this before it mounts the app, so that the page never flashes the wrong one. */
export function applyTheme(host: Host = browserHost, theme: Theme = storedTheme()): void {
  const dark = theme === 'dark' || (theme === 'system' && host.prefersDark());
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.classList.toggle('light', !dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
}

export function chooseTheme(theme: Theme, host: Host): void {
  try {
    if (theme === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    // Storage can be turned off. The choice then lasts until the page is closed.
  }
  applyTheme(host, theme);
}

/** Follows the host while the choice is "system". Returns the function that stops it. */
export const followSystemTheme = (host: Host): (() => void) => host.followDark(() => applyTheme(host));
