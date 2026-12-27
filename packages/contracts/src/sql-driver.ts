import type { SqlDriver, SqlExecutor, SqlValue } from '@starter/core';
import { bytes, expectPortError, plain, type TestApi } from './test-api.ts';

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

async function ids(sql: SqlExecutor): Promise<unknown[]> {
  return (await sql.all('select id from item order by id')).map((row) => row['id']);
}

/** Opens a new, empty database, or one holding the given snapshot. */
export type SqlDriverFactory = (snapshot?: Uint8Array) => SqlDriver | Promise<SqlDriver>;

export function sqlDriverContract(make: SqlDriverFactory, { describe, it, expect }: TestApi): void {
  /** Opens a driver with one table, runs the test, and always closes the driver. */
  const withDriver = (test: (driver: SqlDriver) => Promise<void>) => async (): Promise<void> => {
    const driver = await make();
    try {
      await driver.exec('create table item (id text primary key, n integer not null default 0)');
      await test(driver);
    } finally {
      await driver.close();
    }
  };

  describe('SqlDriver contract', () => {
    it(
      'returns each kind of value as it went in',
      withDriver(async (driver) => {
        await driver.exec('create table v (k text primary key, v)');
        const text = 'naïve — 日本語 🙂';
        const stored: [key: string, value: SqlValue][] = [
          ['text', text],
          ['empty-text', ''],
          ['integer', 9_007_199_254_740_991],
          ['real', -1.5],
          ['null', null],
          ['blob', bytes(0, 1, 254, 255)],
          ['empty-blob', bytes()],
        ];
        for (const pair of stored) await driver.run('insert into v values (?, ?)', pair);
        const rows = await driver.all('select k, v from v');
        const value = (key: string) => rows.find((row) => row['k'] === key)?.['v'];
        expect(value('text')).toBe(text);
        expect(value('empty-text')).toBe('');
        expect(value('integer')).toBe(9_007_199_254_740_991);
        expect(value('real')).toBe(-1.5);
        expect(value('null')).toBe(null);
        expect(plain(value('blob') as Uint8Array)).toEqual([0, 1, 254, 255]);
        expect(plain(value('empty-blob') as Uint8Array)).toEqual([]);
      }),
    );

    it(
      'returns no rows as an empty array, and counts the rows a statement changed',
      withDriver(async (driver) => {
        expect(await driver.all('select * from item')).toEqual([]);
        expect(await driver.run("insert into item (id) values ('a'), ('b'), ('c')")).toEqual({ changes: 3 });
        expect(await driver.run('update item set n = 1 where id > ?', ['a'])).toEqual({ changes: 2 });
        expect(await driver.run("delete from item where id = 'missing'")).toEqual({ changes: 0 });
        expect(await driver.all('select id, n from item where n = ? order by id', [1])).toEqual([
          { id: 'b', n: 1 },
          { id: 'c', n: 1 },
        ]);
      }),
    );

    it(
      'runs several statements in one exec, and keeps user_version',
      withDriver(async (driver) => {
        await driver.exec("insert into item (id) values ('a'); insert into item (id) values ('b'); pragma user_version = 7;");
        expect(await ids(driver)).toEqual(['a', 'b']);
        expect(await driver.all('pragma user_version')).toEqual([{ user_version: 7 }]);
      }),
    );

    it(
      'commits a transaction and returns its result',
      withDriver(async (driver) => {
        const result = await driver.transaction(async (tx) => {
          await tx.run("insert into item (id) values ('a')");
          await tx.run("insert into item (id) values ('b')");
          return (await tx.all('select count(*) as n from item'))[0]?.['n'];
        });
        expect(result).toBe(2);
        expect(await ids(driver)).toEqual(['a', 'b']);
      }),
    );

    it(
      'rolls a failed transaction back and rethrows the same error',
      withDriver(async (driver) => {
        await driver.run("insert into item (id) values ('kept')");
        const failure = new Error('stop');
        let thrown: unknown;
        try {
          await driver.transaction(async (tx) => {
            await tx.run("insert into item (id) values ('lost')");
            await tx.run("delete from item where id = 'kept'");
            throw failure;
          });
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBe(failure);
        expect(await ids(driver)).toEqual(['kept']);
        await driver.run("insert into item (id) values ('after')");
        expect(await ids(driver)).toEqual(['after', 'kept']);
      }),
    );

    it(
      'reports a broken constraint, and rolls the transaction it happened in back',
      withDriver(async (driver) => {
        await driver.run("insert into item (id) values ('a')");
        await expectPortError(expect, () => driver.run("insert into item (id) values ('a')"), 'constraint');
        await expectPortError(expect, () => driver.run('insert into item (id, n) values (?, ?)', ['b', null]), 'constraint');
        await expectPortError(
          expect,
          () =>
            driver.transaction(async (tx) => {
              await tx.run("insert into item (id) values ('c')");
              await tx.run("insert into item (id) values ('a')");
            }),
          'constraint',
        );
        expect(await ids(driver)).toEqual(['a']);
      }),
    );

    it(
      'reports SQL it cannot run as invalid',
      withDriver(async (driver) => {
        await expectPortError(expect, () => driver.run('not sql at all'), 'invalid');
        await expectPortError(expect, () => driver.all('select * from no_such_table'), 'invalid');
        await expectPortError(expect, () => driver.exec('create table item (id)'), 'invalid');
        expect(await ids(driver)).toEqual([]);
      }),
    );

    it(
      'runs calls one at a time, so nothing lands in the middle of a transaction',
      withDriver(async (driver) => {
        const order: string[] = [];
        const first = driver.transaction(async (tx) => {
          order.push('first: start');
          await tx.run("insert into item (id) values ('a')");
          await pause();
          order.push(`first: sees ${String(await ids(tx))}`);
        });
        const second = driver.run("insert into item (id) values ('b')").then(() => order.push('second'));
        const third = driver.transaction(async (tx) => {
          order.push(`third: sees ${String(await ids(tx))}`);
        });
        await Promise.all([first, second, third]);
        expect(order).toEqual(['first: start', 'first: sees a', 'second', 'third: sees a,b']);
      }),
    );

    it(
      'refuses a transaction handle after its transaction has ended',
      withDriver(async (driver) => {
        let kept: SqlExecutor | undefined;
        await driver.transaction(async (tx) => {
          kept = tx;
        });
        await expectPortError(expect, async () => kept?.run("insert into item (id) values ('late')"), 'invalid');
        expect(await ids(driver)).toEqual([]);
      }),
    );

    it(
      'takes a snapshot that opens as the same database',
      withDriver(async (driver) => {
        await driver.run('insert into item (id, n) values (?, ?)', ['kept', 7]);
        await driver.exec('pragma user_version = 3');
        const snapshot = await driver.snapshot();
        await driver.run("insert into item (id) values ('later')");
        const copy = await make(snapshot);
        try {
          expect(await copy.all('select id, n from item')).toEqual([{ id: 'kept', n: 7 }]);
          expect(await copy.all('pragma user_version')).toEqual([{ user_version: 3 }]);
          await copy.run("insert into item (id) values ('in-copy')");
        } finally {
          await copy.close();
        }
        expect(await ids(driver)).toEqual(['kept', 'later']);
      }),
    );

    it('refuses every call after it is closed, and closes twice without complaint', async () => {
      const driver = await make();
      await driver.exec('create table item (id text primary key)');
      await driver.close();
      await driver.close();
      await expectPortError(expect, () => driver.run("insert into item (id) values ('a')"), 'closed');
      await expectPortError(expect, () => driver.all('select 1'), 'closed');
      await expectPortError(expect, () => driver.exec('select 1'), 'closed');
      await expectPortError(expect, () => driver.transaction(async () => undefined), 'closed');
      await expectPortError(expect, () => driver.snapshot(), 'closed');
    });
  });
}
