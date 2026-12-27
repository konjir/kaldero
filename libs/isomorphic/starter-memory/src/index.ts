// The whole app on in-memory adapters. The tests of every feature start from this.
import { startMemoryDevice, type MemoryDevice } from '@starter/adapters-memory';
import type { Databases } from '@starter/core';
import { createApi, type Api } from '@starter/starter-core';
import { schema } from '@starter/starter-storage';

export interface MemoryApp extends MemoryDevice {
  readonly api: Api;
}

/**
 * Starts the app as a composition root does, with every adapter in memory. To see what
 * survives a restart, close `sessions` and start again with the same `databases`.
 */
export async function startMemoryApp(databases?: Databases): Promise<MemoryApp> {
  const device = await startMemoryDevice(schema, databases);
  return { ...device, api: createApi({ sessions: device.sessions, storageInfo: device.storageInfo }) };
}
