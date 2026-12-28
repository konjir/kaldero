import { blobStoreContract, changeLogContract, clockContract, databasesContract, deviceContract, idGeneratorContract, remoteStoreContract, sharingContract, sqlDriverContract, sqliteDeviceContract, storageContract, storageInfoContract, syncContract } from '@starter/contracts';
import { foundationSchema } from '@starter/storage-sqlite';
import { describe, expect, it } from 'bun:test';
import { fakeClock, fakeIdGenerator, memoryBlobStore, memoryChangeLog, memoryDatabases, memoryRemoteStore, memorySharing, memoryStorage, memoryStorageInfo, openMemorySqlDriver, startMemoryDevice } from '../src/index.ts';

const runner = { describe, it, expect };
let generators = 0;

blobStoreContract(memoryBlobStore, runner);
changeLogContract(memoryChangeLog, runner);
remoteStoreContract(memoryRemoteStore, runner);
sharingContract(memorySharing, runner);
sqlDriverContract(openMemorySqlDriver, runner);
storageContract(openMemorySqlDriver, runner);
databasesContract(memoryDatabases, runner);
storageInfoContract(memoryStorageInfo, runner);
storageInfoContract(() => memoryStorageInfo({ grants: false, usedBytes: null }), runner);
sqliteDeviceContract(memoryStorage, runner);
// The memory device as an app's tests start it.
deviceContract(() => {
  const storage = memoryStorage();
  return () => startMemoryDevice(foundationSchema, storage);
}, runner);
syncContract({ database: openMemorySqlDriver, blobStore: memoryBlobStore, remoteStore: memoryRemoteStore }, runner);
clockContract(() => fakeClock(1_800_000_000_000), runner);
idGeneratorContract(() => fakeIdGenerator(`device${(generators += 1)}`), runner);
