// The composition root: the one place in the web app that chooses adapters and wires them to
// ports. To swap an adapter, change it here and nowhere else.
import { randomIdGenerator, systemClock, webCryptoHasher } from '@starter/adapters-standard';
import { connectWebStorage, webStorageInfo } from '@starter/adapters-web';
import { logEvent, PortError } from '@starter/core';
import type { ClientApi } from '@starter/starter-client-api';
import { createApi } from '@starter/starter-core';
import { schema } from '@starter/starter-storage';
import { openSessions } from '@starter/storage-sqlite';

/** Opens this browser's storage and builds the API on it. Only one tab at a time can do this. */
export async function startApi(): Promise<ClientApi> {
  const storage = connectWebStorage();
  const storageInfo = webStorageInfo();
  try {
    const sessions = await openSessions({
      schema,
      databases: storage.databases,
      blobStore: (spaceId) => storage.blobStore(spaceId),
      hasher: webCryptoHasher,
      clock: systemClock,
      ids: randomIdGenerator(),
    });
    // Until the browser agrees, it may clear the data when the device runs short of space.
    logEvent('storage.persist', { granted: await storageInfo.persist().catch(() => false) });
    return createApi({ sessions, storageInfo });
  } catch (error) {
    storage.close();
    if (error instanceof PortError && error.code !== 'unknown') throw error;
    throw new PortError('unavailable', 'This browser can’t store the app’s data here. Private windows and some older browsers can’t.', { cause: error });
  }
}
