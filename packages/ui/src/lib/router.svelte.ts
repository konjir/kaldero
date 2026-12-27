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

/** Keeps `router.path` in step with the URL. Returns the function that stops it. */
export function followUrl(): () => void {
  addEventListener('hashchange', update);
  return () => removeEventListener('hashchange', update);
}

export const hrefOf = (path: string): string => `#${path}`;
