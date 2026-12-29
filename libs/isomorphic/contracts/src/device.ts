import { deviceOwner, PortError, storage as storageModule, type Databases, type Device, type StorageApi } from '@konjir/core';
import { foundationSchema, keepCopyIn, openDevice, type DeviceStorage } from '@konjir/storage-sqlite';
import { exportedSpace, formatHlc, SyncError, type Change } from '@konjir/sync';
import type { Factory, TestApi } from './test-api.ts';

/** Starts a device on the data it was started on before. A test starts it, closes it and starts it again. */
export type StartDevice = () => Promise<Device>;

/** A place a device keeps its data. The databases are there to be looked at when the device keeps its data in SQLite. */
interface Home {
  start: StartDevice;
  databases?: Databases;
}

interface Running {
  storage: StorageApi;
  device: Device;
}

let issued = 0;

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Starts a device and runs the storage use cases on it, as an app does for the person whose device it is. */
async function run({ start }: Home): Promise<Running> {
  const device = await start();
  return {
    device,
    storage: {
      status: () => storageModule.status.run(device, {}, deviceOwner),
      persist: () => storageModule.persist.run(device, {}, deviceOwner),
      exportData: () => storageModule.exportData.run(device, {}, deviceOwner),
      importData: (input) => storageModule.importData.run(device, input, deviceOwner),
    },
  };
}

/** Puts something in the current space's log. No entity is known here, so this is a change the app can only keep. */
async function addData({ device }: Running): Promise<void> {
  const storage = device.sessions.current().space.device;
  const change: Change = { id: `change-${(issued += 1)}`, deviceId: storage.deviceId, timestamp: formatHlc(1_800_000_000_000, issued), schemaVersion: 1, entity: 'made-up', entityId: 'a', operation: 'put', fields: { text: 'kept' } };
  await storage.transaction(async (tx) => {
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

/** What any device does, however it keeps its data. Where the home has databases to look at, they are checked too. */
function behaviors(make: Factory<Home>, { it, expect }: TestApi): void {
  const expectDatabases = async (home: Home, names: string[]): Promise<void> => {
    if (home.databases !== undefined) expect(await home.databases.names()).toEqual(names);
  };

  it('creates one personal space on the first start, and opens the same one on later starts', async () => {
    const home = await make();
    const first = await run(home);
    const status = await first.storage.status();
    expect(status.spaceId.length > 0 && status.deviceId.length > 0 && status.spaceId !== status.deviceId).toBe(true);
    expect(status.writable).toBe(true);
    await expectDatabases(home, ['app', `space-${status.spaceId}`]);
    await first.device.close();

    const second = await run(home);
    const later = await second.storage.status();
    expect([later.spaceId, later.deviceId]).toEqual([status.spaceId, status.deviceId]);
    await expectDatabases(home, ['app', `space-${status.spaceId}`]);
    await second.device.close();
  });

  it('reports what the platform says about storage, and passes on the request to keep the data', async () => {
    const running = await run(await make());
    const { persistent, usedBytes, availableBytes } = await running.device.storageInfo.estimate();
    const status = await running.storage.status();
    expect(status.persistent).toBe(persistent);
    expect(typeof status.usedBytes).toBe(typeof usedBytes);
    expect(typeof status.availableBytes).toBe(typeof availableBytes);
    expect(typeof (await running.storage.persist())).toBe('boolean');
    await running.device.close();
  });

  it('exports the space to one file, which the same device imports with nothing to add', async () => {
    const running = await run(await make());
    await addData(running);
    const { spaceId } = await running.storage.status();
    const file = await running.storage.exportData();
    expect(exportedSpace(file)).toBe(spaceId);
    expect(await running.storage.importData({ file })).toEqual({ changes: 0, blobs: 0, held: 0, switchedSpace: false });
    expect((await running.storage.status()).spaceId).toBe(spaceId);
    await running.device.close();
  });

  it('shows another device’s space after importing its file, under a device ID of its own, and still does after a restart', async () => {
    const old = await run(await make());
    await addData(old);
    const exported = await old.storage.status();
    const file = await old.storage.exportData();
    await old.device.close();

    const home = await make();
    const running = await run(home);
    const before = await running.storage.status();
    expect(await running.storage.importData({ file })).toEqual({ changes: 1, blobs: 0, held: 0, switchedSpace: true });
    const after = await running.storage.status();
    expect(after.spaceId).toBe(exported.spaceId);
    expect(after.deviceId === exported.deviceId).toBe(false);
    // The personal space it replaced never held anything, so its database is gone.
    await expectDatabases(home, ['app', `space-${exported.spaceId}`]);
    expect(before.spaceId === after.spaceId).toBe(false);
    await running.device.close();

    const restarted = await run(home);
    // The sizes are not compared: on a real disk, free space changes from one moment to the next.
    const { spaceId, deviceId, writable } = await restarted.storage.status();
    expect({ spaceId, deviceId, writable }).toEqual({ spaceId: after.spaceId, deviceId: after.deviceId, writable: after.writable });
    // The same file again has nothing new.
    expect(await restarted.storage.importData({ file })).toEqual({ changes: 0, blobs: 0, held: 0, switchedSpace: false });
    await restarted.device.close();
  });

  it('changes nothing when the file is damaged or is not an export', async () => {
    const other = await run(await make());
    await addData(other);
    const file = await other.storage.exportData();
    await other.device.close();

    const home = await make();
    const running = await run(home);
    const before = await running.storage.status();
    const names = await home.databases?.names();
    for (const bad of [file.subarray(0, file.byteLength - 5), new TextEncoder().encode('not an export file'), new Uint8Array()]) {
      const thrown = await failure(() => running.storage.importData({ file: bad }));
      expect(thrown instanceof SyncError).toBe(true);
      expect((thrown as SyncError).code).toBe('unsupported-format');
    }
    expect((await running.storage.status()).spaceId).toBe(before.spaceId);
    if (names !== undefined) await expectDatabases(home, names);
    await running.device.close();
  });
}

/**
 * What every device does, whatever it keeps its data in: the storage use cases every app has,
 * and what happens to a person's data across restarts and imports. `make` gives a new, empty
 * place for a device's data, as the function that starts a device there.
 */
export function deviceContract(make: Factory<StartDevice>, runner: TestApi): void {
  runner.describe('Device contract', () => {
    behaviors(async () => ({ start: await make() }), runner);
  });
}

/**
 * The same, for a platform's SQLite storage, and what is true of its databases besides: which
 * exist after a space is replaced, what a newer version of the app leaves readable, and the
 * copy kept before a migration.
 */
export function sqliteDeviceContract(make: Factory<DeviceStorage>, runner: TestApi): void {
  const { describe, it, expect } = runner;
  /** No app is known here, so the schema has no entities. */
  const makeHome = async (): Promise<Home & { databases: Databases }> => {
    const storage = await make();
    const start: StartDevice = () => openDevice({ schema: foundationSchema, storage, hasher: { sha256 }, clock: { now: () => 1_800_000_000_000 }, ids: { next: () => `id-${(issued += 1)}` } });
    return { start, databases: storage.databases };
  };

  describe('Device contract: SQLite storage', () => {
    behaviors(makeHome, runner);

    it('keeps the database of a space that held data when another space replaces it', async () => {
      const other = await run(await makeHome());
      await addData(other);
      const file = await other.storage.exportData();
      await other.device.close();

      const home = await makeHome();
      const running = await run(home);
      await addData(running);
      const mine = await running.storage.status();
      const result = await running.storage.importData({ file });
      expect(result.switchedSpace).toBe(true);
      expect(await home.databases.names()).toEqual(['app', `space-${mine.spaceId}`, `space-${exportedSpace(file)}`].toSorted());
      await running.device.close();
    });

    it('opens data written by a newer version of the app for reading and export, and refuses to change it', async () => {
      const home = await makeHome();
      const first = await run(home);
      await addData(first);
      const { spaceId } = await first.storage.status();
      await first.device.close();
      const database = await home.databases.open(`space-${spaceId}`);
      await database.exec('pragma user_version = 9999');
      await database.close();

      const older = await run(home);
      expect((await older.storage.status()).writable).toBe(false);
      expect(exportedSpace(await older.storage.exportData())).toBe(spaceId);
      const thrown = await failure(() => addData(older));
      expect(thrown instanceof PortError).toBe(true);
      expect((thrown as PortError).code).toBe('read-only');
      await older.device.close();
    });

    it('keeps one copy of a database from before a migration, replacing the copy before it', async () => {
      const { databases } = await makeHome();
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
