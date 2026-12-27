export type Theme = 'system' | 'light' | 'dark';

const KEY = 'theme';
const darkSystem = (): MediaQueryList => matchMedia('(prefers-color-scheme: dark)');

/** The person's choice. A choice is the app's own setting, not their data, so it stays in the browser. */
export function storedTheme(): Theme {
  try {
    const stored = localStorage.getItem(KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  } catch {
    return 'system';
  }
}

export function applyTheme(theme: Theme = storedTheme()): void {
  const dark = theme === 'dark' || (theme === 'system' && darkSystem().matches);
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.classList.toggle('light', !dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
}

export function chooseTheme(theme: Theme): void {
  try {
    if (theme === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    // Storage can be turned off. The choice then lasts until the page is closed.
  }
  applyTheme(theme);
}

const update = (): void => applyTheme();

/** Follows the system while the choice is "system". Returns the function that stops it. */
export function followSystemTheme(): () => void {
  const system = darkSystem();
  system.addEventListener('change', update);
  return () => system.removeEventListener('change', update);
}
