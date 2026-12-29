import { blobStoreContract, changeLogContract, clockContract, databasesContract, deviceContract, idGeneratorContract, remoteStoreContract, sharingContract, signInContract, sqlDriverContract, sqliteDeviceContract, storageContract, storageInfoContract, syncContract } from '@konjir/contracts';
import { foundationSchema } from '@konjir/storage-sqlite';
import { describe, expect, it } from 'bun:test';
import { fakeClock, fakeIdGenerator, memoryBlobStore, memoryChangeLog, memoryDatabases, memoryRemoteStore, memorySharing, memorySignIn, memoryStorage, memoryStorageInfo, openMemorySqlDriver, startMemoryDevice } from '../src/index.ts';

const runner = { describe, it, expect };
let generators = 0;

blobStoreContract(memoryBlobStore, runner);
changeLogContract(memoryChangeLog, runner);
remoteStoreContract(memoryRemoteStore, runner);
sharingContract(memorySharing, runner);
signInContract(() => {
  const signIn = memorySignIn();
  return { signIn, tokenFor: async (id, claims) => signIn.tokenFor(id, claims), refused: [memorySignIn().tokenFor('ada')] };
}, runner);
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
