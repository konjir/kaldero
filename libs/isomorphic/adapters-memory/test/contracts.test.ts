import { appContract, blobStoreContract, changeLogContract, databasesContract, storageInfoContract, clockContract, idGeneratorContract, remoteStoreContract, sqlDriverContract, storageContract, syncContract } from '@starter/contracts';
import { describe, expect, it } from 'bun:test';
import { fakeClock, fakeIdGenerator, memoryBlobStore, memoryChangeLog, memoryDatabases, memoryRemoteStore, memoryStorageInfo, openMemorySqlDriver } from '../src/index.ts';

const runner = { describe, it, expect };
let generators = 0;

blobStoreContract(memoryBlobStore, runner);
changeLogContract(memoryChangeLog, runner);
remoteStoreContract(memoryRemoteStore, runner);
sqlDriverContract(openMemorySqlDriver, runner);
storageContract(openMemorySqlDriver, runner);
databasesContract(memoryDatabases, runner);
storageInfoContract(memoryStorageInfo, runner);
storageInfoContract(() => memoryStorageInfo({ grants: false, usedBytes: null }), runner);
appContract(() => ({ databases: memoryDatabases(), blobStore: memoryBlobStore, storageInfo: memoryStorageInfo() }), runner);
syncContract({ database: openMemorySqlDriver, blobStore: memoryBlobStore, remoteStore: memoryRemoteStore }, runner);
clockContract(() => fakeClock(1_800_000_000_000), runner);
idGeneratorContract(() => fakeIdGenerator(`device${(generators += 1)}`), runner);
