import { downloadAndUnzipVSCode } from '@vscode/test-electron';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The VS Code the tests run the extension in. A fixed version, so that a test fails only when the extension changes. */
export const EDITOR_VERSION = '1.151.1';

/** Where the test workers find the editor's program. */
export const EDITOR_PATH = 'TEST_EDITOR_PATH';

/** Fetches the editor once for every clone on the machine, before any test starts. */
export default async function fetchEditor(): Promise<void> {
  process.env[EDITOR_PATH] = await downloadAndUnzipVSCode({ version: EDITOR_VERSION, cachePath: join(homedir(), '.vscode-test') });
}
