import type { BlobStore, Clock, Databases, Device, Hasher, IdGenerator, StorageInfo } from '@starter/core';
import { openSessions, type Schema } from './sessions.ts';

/**
 * Where a device keeps its data, as this library needs it: SQLite databases, a blob store for
 * each space, and what the platform says about keeping them. A platform's adapter library
 * offers one of these, already laid out.
 */
export interface DeviceStorage {
  readonly databases: Databases;
  /** The blob store of a space. Each space has its own. */
  blobStore(spaceId: string): BlobStore;
  readonly storageInfo: StorageInfo;
  /** Lets go of whatever the platform holds for these, such as a worker. */
  close?(): void | Promise<void>;
}

export interface DeviceOptions {
  /** What the app stores. Its storage library exports it. */
  readonly schema: Schema;
  readonly storage: DeviceStorage;
  readonly hasher: Hasher;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * Opens a device that keeps its data in SQLite: the current space, migrated and ready. The
 * first time, it creates one personal space. If it can't open, it lets go of the storage.
 */
export async function openDevice({ schema, storage, hasher, clock, ids }: DeviceOptions): Promise<Device> {
  try {
    const sessions = await openSessions({ schema, databases: storage.databases, blobStore: (spaceId) => storage.blobStore(spaceId), hasher, clock, ids });
    return {
      sessions,
      storageInfo: storage.storageInfo,
      async close() {
        await sessions.close();
        await storage.close?.();
      },
    };
  } catch (error) {
    await storage.close?.();
    throw error;
  }
}
