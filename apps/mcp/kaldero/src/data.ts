import { appInfo } from '@konjir/kaldero-core/app-info';

/**
 * The environment variable that names another data folder than the app's own, as the tests do.
 * It is the one the command line reads: the last part of the app's ID, so `com.example.notes` is `NOTES_DATA`.
 */
export const DATA_VARIABLE = `${(appInfo.id.split('.').at(-1) ?? 'app').toUpperCase().replaceAll('-', '_')}_DATA`;
