// Routes live in the URL's hash ("#/settings"), so the app needs nothing from its host: any
// static server works, and so does a file opened by Electron.

function read(): string {
  const path = location.hash.slice(1);
  return path.startsWith('/') ? path : '/';
}

export const router = $state({ path: read() });

const update = (): void => {
  router.path = read();
};

/**
 * Some hosts, such as an editor's web view, do nothing when a link is clicked. So the app
 * follows its own links itself, which in a browser comes to the same thing.
 */
const followLink = (event: MouseEvent): void => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const href = event.target instanceof Element ? event.target.closest('a[href^="#/"]')?.getAttribute('href') : undefined;
  if (href === undefined || href === null) return;
  event.preventDefault();
  location.hash = href;
};

/** Keeps `router.path` in step with the URL. Returns the function that stops it. */
export function followUrl(): () => void {
  addEventListener('hashchange', update);
  // On the document, which hears a click after the app's own handlers and before a host's, which listens on the window.
  document.addEventListener('click', followLink);
  return () => {
    removeEventListener('hashchange', update);
    document.removeEventListener('click', followLink);
  };
}

export const hrefOf = (path: string): string => `#${path}`;
