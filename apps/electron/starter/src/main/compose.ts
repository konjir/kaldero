// The composition root: the one place in the desktop app that chooses adapters and wires them
// to ports. To swap an adapter, change it here and nowhere else.
import { fileBlobStore, nodeDatabases, nodeStorageInfo } from '@starter/adapters-node';
import { randomIdGenerator, systemClock, webCryptoHasher } from '@starter/adapters-standard';
import type { ClientApi } from '@starter/starter-client-api';
import { createApi } from '@starter/starter-core';
import { schema } from '@starter/starter-storage';
import { openSessions } from '@starter/storage-sqlite';
import { join } from 'node:path';

/** Opens the storage in `folder` and builds the API on it. */
export async function startApi(folder: string): Promise<{ api: ClientApi; close(): Promise<void> }> {
  const sessions = await openSessions({
    schema,
    databases: nodeDatabases(join(folder, 'databases')),
    blobStore: (spaceId) => fileBlobStore(join(folder, 'blobs', spaceId)),
    hasher: webCryptoHasher,
    clock: systemClock,
    ids: randomIdGenerator(),
  });
  return { api: createApi({ sessions, storageInfo: nodeStorageInfo(folder) }), close: () => sessions.close() };
}
