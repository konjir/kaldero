// The whole app on in-memory adapters. The tests of every feature start from this.
import { startMemoryDevice, type MemoryDevice } from '@konjir/adapters-memory';
import { compose, createClient, type Handle } from '@konjir/client-api';
import { deviceOwner } from '@konjir/core';
import { deviceModules, type Api } from '@konjir/starter-core';
import { schema } from '@konjir/starter-storage';
import type { DeviceStorage } from '@konjir/storage-sqlite';

export interface MemoryApp extends MemoryDevice {
  /** What every shell gives its transport: takes a call from anyone, and checks it. */
  readonly handle: Handle;
  /** The API as the UI has it, called as the person whose device it is. */
  readonly api: Api;
}

/**
 * Starts the app as a composition root does, on a device in memory. To see what survives a
 * restart, close it and start again with the same `storage`.
 */
export async function startMemoryApp(storage?: DeviceStorage): Promise<MemoryApp> {
  const device = await startMemoryDevice(schema, storage);
  const handle = compose(deviceModules, device);
  return { ...device, handle, api: createClient<Api>((method, input) => handle(method, input, deviceOwner)) };
}
