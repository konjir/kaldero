// The composition root: the one place in this shell that chooses adapters and wires them to
// ports. To swap one, change it here and nowhere else.
import { startDevice } from '@starter/adapters-standard';
import { webStorage } from '@starter/adapters-web';
import { logEvent } from '@starter/core';
import type { ClientApi, Started } from '@starter/starter-client-api';
import { createApi } from '@starter/starter-core';
import { schema } from '@starter/starter-storage';

/** Starts this device on the browser's storage, and builds the API on it. Only one tab at a time can do this. */
export async function startApi(): Promise<Started<ClientApi>> {
  const device = await startDevice(schema, webStorage());
  // Until the browser agrees, it may clear the data when the device runs short of space.
  logEvent('storage.persist', { granted: await device.storageInfo.persist().catch(() => false) });
  return { api: createApi(device), close: () => device.close() };
}
