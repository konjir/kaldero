/**
 * What the UI asks of whatever hosts the page, in the few things where hosts differ. A browser
 * tab and an Electron window do all of it the browser's way, which is `browserHost`. A shell
 * whose host does one differently, such as an editor's web view, passes its own.
 */
export interface Host {
  /** Gives the person a file to keep, under a name they may change. False when the host knows they chose not to keep it. */
  saveFile(name: string, bytes: Uint8Array): Promise<boolean>;
  /** Whether the host shows itself dark right now. The "system" theme follows this. */
  prefersDark(): boolean;
  /** Calls `changed` whenever `prefersDark` may answer differently. Returns the function that stops it. */
  followDark(changed: () => void): () => void;
}

const darkSystem = (): MediaQueryList => matchMedia('(prefers-color-scheme: dark)');

export const browserHost: Host = {
  saveFile(name, bytes) {
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    // A browser doesn't say whether the person kept the file.
    return Promise.resolve(true);
  },
  prefersDark: () => darkSystem().matches,
  followDark(changed) {
    const system = darkSystem();
    system.addEventListener('change', changed);
    return () => system.removeEventListener('change', changed);
  },
};
