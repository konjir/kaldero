import type { Databases } from '@starter/core';
import { expectPortError, type Factory, type TestApi } from './test-api.ts';

export function databasesContract(make: Factory<Databases>, { describe, it, expect }: TestApi): void {
  describe('Databases contract', () => {
    it('creates a database when it is first opened, and keeps its data when it is opened again', async () => {
      const databases = await make();
      const first = await databases.open('notes');
      await first.exec("create table note (body text); insert into note values ('kept'); pragma user_version = 3;");
      await first.close();

      const again = await databases.open('notes');
      expect(await again.all('select body from note')).toEqual([{ body: 'kept' }]);
      expect(await again.all('pragma user_version')).toEqual([{ user_version: 3 }]);
      await again.close();
      await databases.delete('notes');
    });

    it('keeps databases apart, and lists the ones that exist in order', async () => {
      const databases = await make();
      expect(await databases.names()).toEqual([]);
      const b = await databases.open('b');
      const a = await databases.open('a.2');
      await a.exec('create table only_in_a (x integer)');
      expect((await b.all("select name from sqlite_master where name = 'only_in_a'")).length).toBe(0);
      expect(await databases.names()).toEqual(['a.2', 'b']);
      await a.close();
      await b.close();
      expect(await databases.names()).toEqual(['a.2', 'b']);
      await databases.delete('a.2');
      await databases.delete('b');
    });

    it('deletes a database with its data, and deleting one that is missing does nothing', async () => {
      const databases = await make();
      const driver = await databases.open('gone');
      await driver.exec('create table t (x integer); insert into t values (1);');
      await driver.close();

      await databases.delete('gone');
      await databases.delete('gone');
      await databases.delete('never-there');
      expect(await databases.names()).toEqual([]);
      const fresh = await databases.open('gone');
      expect((await fresh.all("select name from sqlite_master where name = 't'")).length).toBe(0);
      await fresh.close();
      await databases.delete('gone');
    });

    it('opens a snapshot as a new database, and never puts one over a database that exists', async () => {
      const databases = await make();
      const original = await databases.open('original');
      await original.exec("create table t (x text); insert into t values ('copied');");
      const snapshot = await original.snapshot();
      await original.exec("update t set x = 'changed later'");
      await original.close();

      const copy = await databases.open('copy', snapshot);
      expect(await copy.all('select x from t')).toEqual([{ x: 'copied' }]);
      await copy.close();
      await expectPortError(expect, () => databases.open('original', snapshot), 'invalid');
      await expectPortError(expect, () => databases.open('copy', snapshot), 'invalid');
      const untouched = await databases.open('original');
      expect(await untouched.all('select x from t')).toEqual([{ x: 'changed later' }]);
      await untouched.close();
      await databases.delete('original');
      await databases.delete('copy');
    });

    it('refuses a name that could reach outside its own storage', async () => {
      const databases = await make();
      for (const name of ['', '.', '..', '.hidden', 'a/b', 'a\\b', 'a b', '../up']) {
        await expectPortError(expect, () => databases.open(name), 'invalid');
        await expectPortError(expect, () => databases.delete(name), 'invalid');
      }
      expect(await databases.names()).toEqual([]);
    });
  });
}
