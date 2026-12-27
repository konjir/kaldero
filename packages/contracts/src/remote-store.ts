import type { RemoteStore } from '@starter/core';
import { bytes, collect, expectPortError, plain, type Factory, type TestApi } from './test-api.ts';

const INVALID_PATHS = ['', '/a', 'a/', 'a//b', '../a', 'a/../b', 'a/./b', 'a\\b', 'a b', 'a:b', 'ä'];

async function paths(store: RemoteStore, prefix: string, after?: string): Promise<string[]> {
  return (await collect(store.list(prefix, after))).map((item) => item.key);
}

export function remoteStoreContract(make: Factory<RemoteStore>, { describe, it, expect }: TestApi): void {
  describe('RemoteStore contract', () => {
    it('returns null for a missing file', async () => {
      const store = await make();
      expect(await store.get('missing.bin')).toBe(null);
      expect(await store.get('no/such/folder/file')).toBe(null);
    });

    it('creates a file once and never overwrites it', async () => {
      const store = await make();
      expect(await store.createIfAbsent('a/one.bin', bytes(1, 2))).toBe('created');
      expect(await store.createIfAbsent('a/one.bin', bytes(9))).toBe('exists');
      expect(plain(await store.get('a/one.bin'))).toEqual([1, 2]);
    });

    it('keeps every byte value, and an empty file', async () => {
      const store = await make();
      const every = Uint8Array.from({ length: 256 }, (_, index) => index);
      await store.createIfAbsent('every', every);
      await store.createIfAbsent('empty', bytes());
      expect(plain(await store.get('every'))).toEqual(Array.from(every));
      expect(plain(await store.get('empty'))).toEqual([]);
    });

    it('lists paths under a prefix in ascending order', async () => {
      const store = await make();
      expect(await paths(store, '')).toEqual([]);
      for (const path of ['b/2', 'a/1', 'b/sub/3', 'c', 'b/1', 'a-b', 'a.b']) await store.createIfAbsent(path, bytes(1));
      expect(await paths(store, '')).toEqual(['a-b', 'a.b', 'a/1', 'b/1', 'b/2', 'b/sub/3', 'c']);
      expect(await paths(store, 'b/')).toEqual(['b/1', 'b/2', 'b/sub/3']);
      expect(await paths(store, 'b/sub/')).toEqual(['b/sub/3']);
      expect(await paths(store, 'a')).toEqual(['a-b', 'a.b', 'a/1']);
      expect(await paths(store, 'nothing/')).toEqual([]);
    });

    it('resumes a listing from a cursor', async () => {
      const store = await make();
      for (const path of ['x/3', 'x/1', 'x/2', 'y/1']) await store.createIfAbsent(path, bytes(1));
      const all = await collect(store.list('x/'));
      expect(all.map((item) => item.key)).toEqual(['x/1', 'x/2', 'x/3']);
      expect(await paths(store, 'x/', all[0]?.cursor)).toEqual(['x/2', 'x/3']);
      expect(await paths(store, 'x/', all[2]?.cursor)).toEqual([]);
    });

    it('deletes a file, and ignores a missing one', async () => {
      const store = await make();
      await store.createIfAbsent('a/one', bytes(1));
      await store.delete('a/one');
      await store.delete('a/one');
      await store.delete('never/was');
      expect(await store.get('a/one')).toBe(null);
      expect(await paths(store, '')).toEqual([]);
      expect(await store.createIfAbsent('a/one', bytes(2))).toBe('created');
    });

    it('refuses a path that is not safe everywhere', async () => {
      const store = await make();
      for (const bad of INVALID_PATHS) {
        await expectPortError(expect, () => store.get(bad), 'invalid');
        await expectPortError(expect, () => store.createIfAbsent(bad, bytes(1)), 'invalid');
        await expectPortError(expect, () => store.delete(bad), 'invalid');
      }
      await expectPortError(expect, () => collect(store.list('../')), 'invalid');
      expect(await paths(store, '')).toEqual([]);
    });
  });
}
