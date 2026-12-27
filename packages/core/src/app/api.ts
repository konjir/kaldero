import type { AppPorts } from './ports.ts';
import { storageApi } from './storage-api.ts';

/**
 * The app's use cases, grouped by feature. This object is what the UI calls, through
 * `client-api`: directly on the web, and over IPC in Electron. Every method takes and returns
 * plain data, so that it can cross a process boundary. The `feature` generator adds to it.
 */
export function createApi(ports: AppPorts) {
  return {
    storage: storageApi(ports),
  };
}

export type Api = ReturnType<typeof createApi>;
