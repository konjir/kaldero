import { blobStoreContract, databasesContract, remoteStoreContract, sharingContract, sqlDriverContract, sqliteDeviceContract, storageContract, storageInfoContract, syncContract } from '@starter/contracts';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { fileBlobStore, folderRemoteStore, nodeDatabases, nodeStorage, nodeStorageInfo, openNodeSqlDriver, socketSharing } from '../src/index.ts';

const runner = { describe, it, expect };
const folders: string[] = [];

/** A new empty folder for each adapter under test. All are removed at the end. */
async function emptyFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'adapters-node-'));
  folders.push(folder);
  return folder;
}

afterAll(async () => {
  await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
});

const openDatabase = async (snapshot?: Uint8Array) => openNodeSqlDriver(join(await emptyFolder(), 'space.sqlite'), snapshot);

sqlDriverContract(openDatabase, runner);
storageContract(openDatabase, runner);
blobStoreContract(async () => fileBlobStore(await emptyFolder()), runner);
databasesContract(async () => nodeDatabases(join(await emptyFolder(), 'not-made-yet')), runner);
storageInfoContract(async () => nodeStorageInfo(join(await emptyFolder(), 'not-made-yet')), runner);
// A device's data as every Node shell lays it out: one folder holding databases and blobs.
sqliteDeviceContract(async () => nodeStorage(await emptyFolder()), runner);
remoteStoreContract(async () => folderRemoteStore(await emptyFolder()), runner);
// Copies in one process stand in for processes: SQLite's lock and the socket treat them the same.
sharingContract(async () => {
  const folder = join(await emptyFolder(), 'not-made-yet');
  return () => socketSharing(folder);
}, runner);
// The engine against real files: SQLite databases, blob folders and a remote that is a folder.
syncContract({ database: openDatabase, blobStore: async () => fileBlobStore(await emptyFolder()), remoteStore: async () => folderRemoteStore(await emptyFolder()) }, runner);
