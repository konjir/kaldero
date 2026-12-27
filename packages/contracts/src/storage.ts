import { PortError, type SqlDriver } from '@starter/core';
import { foundationMigration, migrate, MigrationError, sqliteChangeLog, type Migration } from '@starter/storage-sqlite';
import { changeLogContract } from './change-log.ts';
import { listQueryContract } from './list-query.ts';
import type { SqlDriverFactory } from './sql-driver.ts';
import { expectPortError, type TestApi } from './test-api.ts';

const addNote: Migration = {
  version: 2,
  name: 'add-note',
  async up(tx) {
    await tx.exec('create table note (id text primary key, body text not null) strict');
    await tx.run("insert into note values ('first', 'hello')");
  },
};
const addTitle: Migration = {
  version: 3,
  name: 'add-title',
  async up(tx) {
    await tx.exec("alter table note add column title text not null default ''");
  },
};
const broken: Migration = {
  version: 3,
  name: 'broken',
  async up(tx) {
    await tx.exec('drop table note');
    await tx.exec('this is not sql');
  },
};

async function version(driver: SqlDriver): Promise<unknown> {
  return (await driver.all('pragma user_version'))[0]?.['user_version'];
}

/**
 * The storage layer, run against a real driver: migrations and the SQLite change log behave
 * the same on every SQLite binding only if each binding passes this.
 */
export function storageContract(make: SqlDriverFactory, api: TestApi): void {
  const { describe, it, expect } = api;
  const copies: { snapshot: Uint8Array; version: number }[] = [];
  const keepCopy = async (snapshot: Uint8Array, at: number): Promise<void> => {
    copies.push({ snapshot, version: at });
  };
  const withDriver = (test: (driver: SqlDriver) => Promise<void>) => async (): Promise<void> => {
    copies.length = 0;
    const driver = await make();
    try {
      await test(driver);
    } finally {
      await driver.close();
    }
  };

  changeLogContract(async () => {
    const driver = await make();
    await migrate(driver, [foundationMigration], { keepCopy });
    return sqliteChangeLog(driver);
  }, api);

  listQueryContract(make, api);

  describe('Storage contract: migrations', () => {
    it(
      'brings a new database to the latest version, without keeping a copy of nothing',
      withDriver(async (driver) => {
        expect(await migrate(driver, [foundationMigration, addNote], { keepCopy })).toEqual({ from: 0, to: 2, applied: ['foundation', 'add-note'], writable: true });
        expect(await version(driver)).toBe(2);
        expect(await driver.all('select * from note')).toEqual([{ id: 'first', body: 'hello' }]);
        expect(copies.length).toBe(0);
      }),
    );

    it(
      'does nothing to a database that is up to date',
      withDriver(async (driver) => {
        await migrate(driver, [foundationMigration, addNote], { keepCopy });
        expect(await migrate(driver, [foundationMigration, addNote], { keepCopy })).toEqual({ from: 2, to: 2, applied: [], writable: true });
        expect(copies.length).toBe(0);
      }),
    );

    it(
      'keeps a recoverable copy before it changes existing data',
      withDriver(async (driver) => {
        await migrate(driver, [foundationMigration, addNote], { keepCopy });
        const result = await migrate(driver, [foundationMigration, addNote, addTitle], { keepCopy });
        expect(result.applied).toEqual(['add-title']);
        expect(copies.map((copy) => copy.version)).toEqual([2]);
        const copy = await make(copies[0]?.snapshot);
        try {
          expect(await version(copy)).toBe(2);
          expect(await copy.all('select * from note')).toEqual([{ id: 'first', body: 'hello' }]);
        } finally {
          await copy.close();
        }
      }),
    );

    it(
      'leaves the data and the version untouched when a migration fails',
      withDriver(async (driver) => {
        await migrate(driver, [foundationMigration, addNote], { keepCopy });
        let thrown: unknown;
        try {
          await migrate(driver, [foundationMigration, addNote, broken], { keepCopy });
        } catch (error) {
          thrown = error;
        }
        expect(thrown instanceof MigrationError).toBe(true);
        expect((thrown as MigrationError).version).toBe(3);
        expect((thrown as MigrationError).cause instanceof PortError).toBe(true);
        expect(await version(driver)).toBe(2);
        expect(await driver.all('select * from note')).toEqual([{ id: 'first', body: 'hello' }]);
        expect((await migrate(driver, [foundationMigration, addNote, addTitle], { keepCopy })).applied).toEqual(['add-title']);
      }),
    );

    it(
      'opens a database written by a newer app for reading only',
      withDriver(async (driver) => {
        await migrate(driver, [foundationMigration, addNote, addTitle], { keepCopy });
        copies.length = 0;
        expect(await migrate(driver, [foundationMigration, addNote], { keepCopy })).toEqual({ from: 3, to: 3, applied: [], writable: false });
        expect(copies.length).toBe(0);
        expect((await driver.all('select id from note')).length).toBe(1);
        await expectPortError(expect, () => driver.run("insert into note (id, body) values ('x', 'y')"), 'read-only');
        await expectPortError(expect, () => driver.exec('drop table note'), 'read-only');
        expect(await version(driver)).toBe(3);
      }),
    );

    it(
      'refuses a migration list with a gap or out of order',
      withDriver(async (driver) => {
        await expectPortError(expect, () => migrate(driver, [foundationMigration, addTitle], { keepCopy }), 'invalid');
        await expectPortError(expect, () => migrate(driver, [addNote, foundationMigration], { keepCopy }), 'invalid');
        expect(await version(driver)).toBe(0);
      }),
    );
  });
}
