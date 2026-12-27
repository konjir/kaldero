import { PortError, storageApi, type BlobStore, type Databases, type StorageApi, type StorageInfo } from '@starter/core';
import { foundationSchema, keepCopyIn, openSessions, type OpenSessions } from '@starter/storage-sqlite';
import { exportedSpace, formatHlc, SyncError, type Change } from '@starter/sync';
import type { Factory, TestApi } from './test-api.ts';

/** The storage of one device, as a composition root would choose it. */
export interface AppDevice {
  databases: Databases;
  blobStore(spaceId: string): BlobStore;
  storageInfo: StorageInfo;
}

interface Running {
  storage: StorageApi;
  sessions: OpenSessions;
}

let issued = 0;

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Starts storage on a device, as an app's composition root does. No app is known here, so the schema has no entities. */
async function start(device: AppDevice): Promise<Running> {
  const sessions = await openSessions({
    schema: foundationSchema,
    databases: device.databases,
    blobStore: device.blobStore,
    hasher: { sha256 },
    clock: { now: () => 1_800_000_000_000 },
    ids: { next: () => `id-${(issued += 1)}` },
  });
  return { sessions, storage: storageApi({ sessions, storageInfo: device.storageInfo }) };
}

/** Puts something in the current space's log. No entity is known here, so this is a change the app can only keep. */
async function addData(running: Running): Promise<void> {
  const { device } = running.sessions.current().space;
  const change: Change = { id: `change-${(issued += 1)}`, deviceId: device.deviceId, timestamp: formatHlc(1_800_000_000_000, issued), schemaVersion: 1, entity: 'made-up', entityId: 'a', operation: 'put', fields: { text: 'kept' } };
  await device.transaction(async (tx) => {
    await tx.append([change]);
  });
}

async function failure(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  return undefined;
}

/**
 * The storage use cases every app has, over real adapters: what the settings screen relies on, and what
 * happens to a person's data across restarts, imports and app versions.
 */
export function appContract(make: Factory<AppDevice>, { describe, it, expect }: TestApi): void {
  describe('App contract: storage', () => {
    it('creates one personal space on the first start, and opens the same one on later starts', async () => {
      const device = await make();
      const first = await start(device);
      const status = await first.storage.status();
      expect(status.spaceId.length > 0 && status.deviceId.length > 0 && status.spaceId !== status.deviceId).toBe(true);
      expect(status.writable).toBe(true);
      expect(await device.databases.names()).toEqual(['app', `space-${status.spaceId}`]);
      await first.sessions.close();

      const second = await start(device);
      const later = await second.storage.status();
      expect([later.spaceId, later.deviceId]).toEqual([status.spaceId, status.deviceId]);
      expect(await device.databases.names()).toEqual(['app', `space-${status.spaceId}`]);
      await second.sessions.close();
    });

    it('reports what the platform says about storage, and passes on the request to keep the data', async () => {
      const device = await make();
      const running = await start(device);
      const { persistent, usedBytes, availableBytes } = await device.storageInfo.estimate();
      const status = await running.storage.status();
      expect(status.persistent).toBe(persistent);
      expect(typeof status.usedBytes).toBe(typeof usedBytes);
      expect(typeof status.availableBytes).toBe(typeof availableBytes);
      expect(typeof (await running.storage.persist())).toBe('boolean');
      await running.sessions.close();
    });

    it('exports the space to one file, which the same device imports with nothing to add', async () => {
      const running = await start(await make());
      await addData(running);
      const { spaceId } = await running.storage.status();
      const file = await running.storage.exportData();
      expect(exportedSpace(file)).toBe(spaceId);
      expect(await running.storage.importData(file)).toEqual({ changes: 0, blobs: 0, held: 0, switchedSpace: false });
      expect((await running.storage.status()).spaceId).toBe(spaceId);
      await running.sessions.close();
    });

    it('shows another device’s space after importing its file, under a device ID of its own, and still does after a restart', async () => {
      const old = await start(await make());
      await addData(old);
      const exported = await old.storage.status();
      const file = await old.storage.exportData();
      await old.sessions.close();

      const device = await make();
      const running = await start(device);
      const before = await running.storage.status();
      expect(await running.storage.importData(file)).toEqual({ changes: 1, blobs: 0, held: 0, switchedSpace: true });
      const after = await running.storage.status();
      expect(after.spaceId).toBe(exported.spaceId);
      expect(after.deviceId === exported.deviceId).toBe(false);
      // The personal space it replaced never held anything, so its database is gone.
      expect(await device.databases.names()).toEqual(['app', `space-${exported.spaceId}`]);
      expect(before.spaceId === after.spaceId).toBe(false);
      await running.sessions.close();

      const restarted = await start(device);
      // The sizes are not compared: on a real disk, free space changes from one moment to the next.
      const { spaceId, deviceId, writable } = await restarted.storage.status();
      expect({ spaceId, deviceId, writable }).toEqual({ spaceId: after.spaceId, deviceId: after.deviceId, writable: after.writable });
      // The same file again has nothing new.
      expect(await restarted.storage.importData(file)).toEqual({ changes: 0, blobs: 0, held: 0, switchedSpace: false });
      await restarted.sessions.close();
    });

    it('keeps the database of a space that held data when another space replaces it', async () => {
      const other = await start(await make());
      await addData(other);
      const file = await other.storage.exportData();
      await other.sessions.close();

      const device = await make();
      const running = await start(device);
      await addData(running);
      const mine = await running.storage.status();
      const result = await running.storage.importData(file);
      expect(result.switchedSpace).toBe(true);
      expect(await device.databases.names()).toEqual(['app', `space-${mine.spaceId}`, `space-${exportedSpace(file)}`].toSorted());
      await running.sessions.close();
    });

    it('changes nothing when the file is damaged or is not an export', async () => {
      const other = await start(await make());
      await addData(other);
      const file = await other.storage.exportData();
      await other.sessions.close();

      const device = await make();
      const running = await start(device);
      const before = await running.storage.status();
      const names = await device.databases.names();
      for (const bad of [file.subarray(0, file.byteLength - 5), new TextEncoder().encode('not an export file'), new Uint8Array()]) {
        const thrown = await failure(() => running.storage.importData(bad));
        expect(thrown instanceof SyncError).toBe(true);
        expect((thrown as SyncError).code).toBe('unsupported-format');
      }
      expect((await running.storage.status()).spaceId).toBe(before.spaceId);
      expect(await device.databases.names()).toEqual(names);
      await running.sessions.close();
    });

    it('opens data written by a newer version of the app for reading and export, and refuses to change it', async () => {
      const device = await make();
      const first = await start(device);
      await addData(first);
      const { spaceId } = await first.storage.status();
      await first.sessions.close();
      const database = await device.databases.open(`space-${spaceId}`);
      await database.exec('pragma user_version = 9999');
      await database.close();

      const older = await start(device);
      expect((await older.storage.status()).writable).toBe(false);
      expect(exportedSpace(await older.storage.exportData())).toBe(spaceId);
      const thrown = await failure(() => addData(older));
      expect(thrown instanceof PortError).toBe(true);
      expect((thrown as PortError).code).toBe('read-only');
      await older.sessions.close();
    });

    it('keeps one copy of a database from before a migration, replacing the copy before it', async () => {
      const { databases } = await make();
      const original = await databases.open('space-x');
      await original.exec("create table t (x text); insert into t values ('as it was');");
      const keepCopy = keepCopyIn(databases, 'space-x');
      await keepCopy(await original.snapshot(), 1);
      await original.exec("update t set x = 'migrated once'");
      await keepCopy(await original.snapshot(), 2);
      await keepCopy(await original.snapshot(), 2);
      await original.close();

      expect(await databases.names()).toEqual(['space-x', 'space-x-before-migrating-from-v2']);
      const copy = await databases.open('space-x-before-migrating-from-v2');
      expect(await copy.all('select x from t')).toEqual([{ x: 'migrated once' }]);
      await copy.close();
      await databases.delete('space-x');
      await databases.delete('space-x-before-migrating-from-v2');
    });
  });
}
