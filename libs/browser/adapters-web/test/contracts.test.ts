import { blobStoreContract, databasesContract, sqlDriverContract, sqliteDeviceContract, storageContract, storageInfoContract } from '@starter/contracts';
import { assertDatabaseName, type BlobStore, type Databases, type SqlDriver } from '@starter/core';
import { afterAll, describe, expect, it } from 'vitest';
import { connectWebStorage, webStorageInfo } from '../src/index.ts';

const runner = { describe, it, expect };
const storage = connectWebStorage();
// The browser profile is kept between runs, and one worker serves every test here. So each
// test gets names of its own, and everything this run made is removed at the end.
const run = `test-${Date.now().toString(36)}`;
const blobStores: string[] = [];
let count = 0;

function isName(name: string): boolean {
  try {
    assertDatabaseName(name);
    return true;
  } catch {
    return false;
  }
}

/** Databases that are a slice of the origin's: only names with this prefix, which is hidden. */
function scoped(prefix: string): Databases {
  const { databases } = storage;
  return {
    // The prefix would turn a bad name into a good one, so a bad name is passed on as it is, to be refused.
    open: (name, snapshot) => databases.open(isName(name) ? `${prefix}${name}` : name, snapshot),
    delete: (name) => databases.delete(isName(name) ? `${prefix}${name}` : name),
    names: async () => (await databases.names()).filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length)),
  };
}

const newDatabases = (): Databases => scoped(`${run}-${(count += 1)}-`);

/** A new database that deletes itself when the contract closes it. */
async function openDatabase(snapshot?: Uint8Array): Promise<SqlDriver> {
  const name = `${run}-${(count += 1)}`;
  const driver = await storage.databases.open(name, snapshot);
  return {
    ...driver,
    async close() {
      await driver.close();
      await storage.databases.delete(name);
    },
  };
}

function newBlobStore(name = `${run}-${(count += 1)}`): BlobStore {
  blobStores.push(name);
  return storage.blobStore(name);
}

afterAll(async () => {
  for (const name of await storage.databases.names()) if (name.startsWith('test-')) await storage.databases.delete(name);
  for (const name of blobStores) await storage.deleteBlobStore(name);
  storage.close();
});

sqlDriverContract(openDatabase, runner);
storageContract(openDatabase, runner);
databasesContract(newDatabases, runner);
blobStoreContract(() => newBlobStore(), runner);
storageInfoContract(webStorageInfo, runner);
// A device's data as the web app lays it out. Every test here shares one worker, so nothing closes it.
sqliteDeviceContract(() => {
  const prefix = `${run}-${(count += 1)}-`;
  return { databases: scoped(prefix), blobStore: (spaceId) => newBlobStore(`${prefix}${spaceId}`), storageInfo: webStorageInfo() };
}, runner);

describe('web storage', () => {
  it('keeps a blob beside its database, in a store of its own', async () => {
    const name = `${run}-kept`;
    const hash = 'ab'.repeat(32);
    await newBlobStore(name).putIfAbsent(hash, Uint8Array.of(1, 2, 3));
    expect(Array.from((await storage.blobStore(name).get(hash)) ?? [])).toEqual([1, 2, 3]);
    expect(await newBlobStore(`${name}-other`).has(hash)).toBe(false);
  });

  it('refuses a blob store name that could leave its folder', async () => {
    for (const bad of ['', '..', 'a/b', 'a b']) await expect(storage.blobStore(bad).has('ab'.repeat(32))).rejects.toMatchObject({ code: 'invalid' });
  });
});
