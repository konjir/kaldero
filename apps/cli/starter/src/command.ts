import { appInfo } from '@starter/starter-core/app-info';

/** What people type to run the app: the last part of its ID, so `com.example.notes` is `notes`. */
export const command = appInfo.id.split('.').at(-1) ?? 'app';

/** The environment variable that names another data folder than the app's own, as the tests do. */
export const DATA_VARIABLE = `${command.toUpperCase().replaceAll('-', '_')}_DATA`;
