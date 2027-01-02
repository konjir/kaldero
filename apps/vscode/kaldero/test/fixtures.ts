import { test as base, expect, type ElectronApplication, type FrameLocator, type Page } from '@playwright/test';
import { appInfo } from '@konjir/kaldero-core/app-info';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_VARIABLE } from '../src/extension-info.ts';
import { EDITOR_PATH } from './editor.ts';

const extension = fileURLToPath(new URL('../dist', import.meta.url));

export interface Running {
  readonly app: ElectronApplication;
  /** The editor's window. */
  readonly window: Page;
  /** The app's page, inside its panel. */
  readonly ui: FrameLocator;
}

export interface Editor {
  /** The folder the app keeps its data in. */
  readonly data: string;
  /** What the app's page logged as an error. A test that expects some takes them out. */
  readonly errors: string[];
  /** Starts the editor with the extension in it. Each start uses the same data and the same settings folder. */
  launch(): Promise<Running>;
  /** Changes the editor's settings, also while it runs. */
  settings(changed: Record<string, unknown>): Promise<void>;
}

/** This process's environment, without the variables that are named and not set. */
const environment = (): Record<string, string> => Object.fromEntries(Object.entries(process.env).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])));

/** Runs the command that opens the app, as a person would, and returns the app's page. */
export async function openApp(window: Page): Promise<FrameLocator> {
  await window.locator('.monaco-workbench').waitFor();
  const palette = window.locator('.quick-input-widget');
  // The editor shows its window before it has read its extensions, and a palette opened by then
  // never lists their commands. So the palette is opened again until the command is in it.
  await expect(async () => {
    await window.keyboard.press('Escape');
    await window.keyboard.press('F1');
    await palette.locator('input').fill(`>${appInfo.name}: Open`);
    await palette.getByRole('option', { name: `${appInfo.name}: Open` }).first().waitFor({ timeout: 2000 });
  }).toPass({ timeout: 60_000 });
  await window.keyboard.press('Enter');
  // VS Code shows a web view's page in a frame inside a frame.
  const ui = window.frameLocator('iframe.webview.ready').frameLocator('iframe#active-frame');
  await expect(ui.getByRole('heading', { level: 1, name: 'Sessions' })).toBeVisible();
  return ui;
}

/**
 * `editor` is a VS Code that belongs to the test, with its own settings and its own data
 * folder for the app. A test fails if the app's page logs an error, which is how a Content
 * Security Policy violation shows up.
 */
export const test = base.extend<{ editor: Editor }>({
  editor: async ({ playwright }, use) => {
    // VS Code is an Electron app, so Playwright's launcher for those starts it.
    const { _electron: electron } = playwright;
    const errors: string[] = [];
    // Short, because the editor makes a socket in its folder, and a socket's path may not be long.
    const root = await mkdtemp(join(tmpdir(), 'vsc-'));
    const data = join(root, 'data');
    const apps: ElectronApplication[] = [];
    let current: Record<string, unknown> = {
      // The editor's own dialogs, which a test can fill in, and not the system's.
      'files.simpleDialog.enable': true,
      'workbench.colorTheme': 'Default Dark Modern',
      'window.autoDetectColorScheme': false,
      'workbench.startupEditor': 'none',
      'telemetry.telemetryLevel': 'off',
      'update.mode': 'none',
    };
    const settings = async (changed: Record<string, unknown>): Promise<void> => {
      current = { ...current, ...changed };
      await mkdir(join(root, 'user/User'), { recursive: true });
      await writeFile(join(root, 'user/User/settings.json'), JSON.stringify(current));
    };
    await mkdir(join(root, 'home'));
    await settings({});
    await use({
      data,
      errors,
      settings,
      async launch() {
        const app = await electron.launch({
          executablePath: process.env[EDITOR_PATH]!,
          args: [`--extensionDevelopmentPath=${extension}`, `--user-data-dir=${join(root, 'user')}`, `--extensions-dir=${join(root, 'extensions')}`, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-updates', '--disable-telemetry', '--no-sandbox'],
          env: { ...environment(), HOME: join(root, 'home'), SHLVL: '1', [DATA_VARIABLE]: data },
        });
        apps.push(app);
        const window = await app.firstWindow();
        // The window reports the errors of the app's page along with the editor's own, which come from the editor's files.
        window.on('console', (message) => {
          if (message.type() === 'error' && !message.location().url.startsWith('vscode-file://')) errors.push(`console: ${message.text()}`);
        });
        return { app, window, ui: await openApp(window) };
      },
    });
    // A test may have closed its editor already.
    await Promise.all(apps.map((app) => app.close().catch(() => undefined)));
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
    expect(errors).toEqual([]);
  },
});

export { expect };

/** Opens the settings screen and returns the space and device the app reports. */
export async function storageIds(ui: FrameLocator): Promise<{ space: string; device: string }> {
  await ui.getByRole('link', { name: 'Settings' }).click();
  const space = ui.getByTestId('space-id');
  await expect(space).toHaveText(/.+/);
  return { space: await space.innerText(), device: await ui.getByTestId('device-id').innerText() };
}
