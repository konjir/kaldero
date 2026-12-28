import { appInfo } from '@starter/starter-core/app-info';

const parts = appInfo.id.split('.');

/**
 * VS Code knows an extension as `<publisher>.<name>`. Both come from the app's ID: the name is
 * its last part and the publisher the part before, so `com.example.notes` is `example.notes`.
 * VS Code names the extension's data folder by this, so it must never change once released.
 */
export const extension = {
  name: parts.at(-1) ?? '',
  publisher: parts.at(-2) ?? '',
  /** The oldest VS Code the extension runs in. Its Node must have `node:sqlite`. */
  engine: '^1.150.0',
} as const;

/** The environment variable that names another data folder than the app's own, as the tests do. */
export const DATA_VARIABLE = `${extension.name.toUpperCase().replaceAll('-', '_')}_DATA`;

/** The command that opens the app. */
export const OPEN_COMMAND = `${extension.name}.open`;

/** VS Code's name for the kind of panel the app is shown in. */
export const VIEW_TYPE = `${extension.name}.app`;

/**
 * Stands in the built page for the origin its files are served from. A webview's files have
 * an origin of their own, which is known only when the page is loaded, and the extension
 * fills it in then.
 */
export const PAGE_SOURCE = 'app-files-source';
