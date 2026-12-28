// The whole app on in-memory adapters. The tests of every feature start from this.
import { startMemoryDevice, type MemoryDevice } from '@starter/adapters-memory';
import { createApi, type Api } from '@starter/starter-core';
import { schema } from '@starter/starter-storage';
import type { DeviceStorage } from '@starter/storage-sqlite';

export interface MemoryApp extends MemoryDevice {
  readonly api: Api;
}

/**
 * Starts the app as a composition root does, on a device in memory. To see what survives a
 * restart, close it and start again with the same `storage`.
 */
export async function startMemoryApp(storage?: DeviceStorage): Promise<MemoryApp> {
  const device = await startMemoryDevice(schema, storage);
  return { ...device, api: createApi(device) };
}
