import { createApi, type Api, type BlobStore, type Databases } from '@starter/core';
import { openSessions, type OpenSessions } from '@starter/storage-sqlite';
import { memoryBlobStore } from './blob-store.ts';
import { memoryDatabases } from './databases.ts';
import { fakeClock, fakeIdGenerator } from './fakes.ts';
import { memoryStorageInfo } from './storage-info.ts';

export interface MemoryApp {
  readonly api: Api;
  readonly sessions: OpenSessions;
  /** Pass these to `startMemoryApp` to start the app again on the same data. */
  readonly databases: Databases;
}

let started = 0;

// The blobs that go with each set of databases, so that they too are there when the app starts again.
const blobStores = new WeakMap<Databases, Map<string, BlobStore>>();

function blobStoreIn(databases: Databases): (spaceId: string) => BlobStore {
  const stores = blobStores.get(databases) ?? new Map<string, BlobStore>();
  blobStores.set(databases, stores);
  return (spaceId) => {
    const store = stores.get(spaceId) ?? memoryBlobStore();
    stores.set(spaceId, store);
    return store;
  };
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * The whole app on in-memory adapters, wired as a composition root wires it. Tests of use
 * cases start from this. To see what survives a restart, close `sessions` and start again
 * with the same `databases`.
 */
export async function startMemoryApp(databases: Databases = memoryDatabases()): Promise<MemoryApp> {
  started += 1;
  const sessions = await openSessions({
    databases,
    blobStore: blobStoreIn(databases),
    hasher: { sha256 },
    clock: fakeClock(1_800_000_000_000),
    // Each start makes IDs of its own, as two runs of a real app do.
    ids: fakeIdGenerator(`run${started}`),
  });
  return { api: createApi({ sessions, storageInfo: memoryStorageInfo() }), sessions, databases };
}
