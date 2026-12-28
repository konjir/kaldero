import type { DeviceStorage } from '@starter/storage-sqlite';
import { join } from 'node:path';
import { fileBlobStore } from './blob-store.ts';
import { nodeDatabases } from './databases.ts';
import { nodeStorageInfo } from './storage-info.ts';

/** A device's data in one folder on disk: its databases, and the blobs of each space. The folder is made when first written to. */
export function nodeStorage(folder: string): DeviceStorage {
  return {
    databases: nodeDatabases(join(folder, 'databases')),
    blobStore: (spaceId) => fileBlobStore(join(folder, 'blobs', spaceId)),
    storageInfo: nodeStorageInfo(folder),
  };
}
