import type { BlobStore, Device } from '@starter/core';
import { openDevice, type DeviceStorage, type Schema } from '@starter/storage-sqlite';
import { memoryBlobStore } from './blob-store.ts';
import { memoryDatabases } from './databases.ts';
import { fakeClock, fakeIdGenerator } from './fakes.ts';
import { memoryStorageInfo } from './storage-info.ts';

/** A device's data in memory. It lives as long as this object, so a device started on it again finds what the last one left. */
export function memoryStorage(): DeviceStorage {
  const blobs = new Map<string, BlobStore>();
  return {
    databases: memoryDatabases(),
    blobStore(spaceId) {
      const store = blobs.get(spaceId) ?? memoryBlobStore();
      blobs.set(spaceId, store);
      return store;
    },
    storageInfo: memoryStorageInfo(),
  };
}

export interface MemoryDevice extends Device {
  /** Pass this to `startMemoryDevice` to start again on the same data. */
  readonly storage: DeviceStorage;
}

let started = 0;

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * A device in memory, with a clock and IDs that a test can predict. An app builds its API on
 * this to test its use cases. To see what survives a restart, close the device and start
 * another on the same `storage`.
 */
export async function startMemoryDevice(schema: Schema, storage: DeviceStorage = memoryStorage()): Promise<MemoryDevice> {
  started += 1;
  const device = await openDevice({
    schema,
    storage,
    hasher: { sha256 },
    clock: fakeClock(1_800_000_000_000),
    // Each start makes IDs of its own, as two runs of a real app do.
    ids: fakeIdGenerator(`run${started}`),
  });
  return { ...device, storage };
}
