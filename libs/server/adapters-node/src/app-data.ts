import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * The folder where this person's apps keep their data, and under it the one for the app with
 * this ID. It is the folder Electron calls `appData`, so every shell of an app on a machine
 * finds the same one: Application Support on a Mac, %APPDATA% on Windows, and the XDG config
 * folder elsewhere.
 */
export function appDataFolder(id: string): string {
  const home = homedir();
  if (process.platform === 'darwin') return join(home, 'Library', 'Application Support', id);
  if (process.platform === 'win32') return join(process.env['APPDATA'] ?? join(home, 'AppData', 'Roaming'), id);
  return join(process.env['XDG_CONFIG_HOME'] ?? join(home, '.config'), id);
}
