import type { BlobStore } from '@starter/core';
import { bytes, collect, expectPortError, plain, type Factory, type TestApi } from './test-api.ts';

const hash = (character: string): string => character.repeat(64);
const MALFORMED = ['', 'a'.repeat(63), 'a'.repeat(65), 'A'.repeat(64), 'g'.repeat(64), `../${'a'.repeat(61)}`];

export function blobStoreContract(make: Factory<BlobStore>, { describe, it, expect }: TestApi): void {
  describe('BlobStore contract', () => {
    it('returns null for a missing blob', async () => {
      const store = await make();
      expect(await store.get(hash('a'))).toBe(null);
      expect(await store.has(hash('a'))).toBe(false);
    });

    it('stores a blob once and never overwrites it', async () => {
      const store = await make();
      expect(await store.putIfAbsent(hash('a'), bytes(1, 2, 3))).toBe('created');
      expect(await store.putIfAbsent(hash('a'), bytes(9))).toBe('exists');
      expect(plain(await store.get(hash('a')))).toEqual([1, 2, 3]);
      expect(await store.has(hash('a'))).toBe(true);
    });

    it('keeps every byte value', async () => {
      const store = await make();
      const every = Uint8Array.from({ length: 256 }, (_, index) => index);
      await store.putIfAbsent(hash('b'), every);
      expect(plain(await store.get(hash('b')))).toEqual(Array.from(every));
    });

    it('stores an empty blob, which is not a missing one', async () => {
      const store = await make();
      expect(await store.putIfAbsent(hash('e'), bytes())).toBe('created');
      expect(plain(await store.get(hash('e')))).toEqual([]);
      expect(await store.has(hash('e'))).toBe(true);
    });

    it('is not changed when the caller later edits its bytes', async () => {
      const store = await make();
      const mine = bytes(1, 2, 3);
      await store.putIfAbsent(hash('c'), mine);
      mine[0] = 99;
      const theirs = await store.get(hash('c'));
      expect(plain(theirs)).toEqual([1, 2, 3]);
      if (theirs !== null) theirs[1] = 99;
      expect(plain(await store.get(hash('c')))).toEqual([1, 2, 3]);
    });

    it('lists each hash once, in a stable order, and resumes from a cursor', async () => {
      const store = await make();
      expect(await collect(store.list())).toEqual([]);
      const hashes = ['d', '1', 'f', '7'].map(hash);
      for (const each of hashes) await store.putIfAbsent(each, bytes(1));
      const all = await collect(store.list());
      expect(all.map((item) => item.key).toSorted()).toEqual(hashes.toSorted());
      expect((await collect(store.list())).map((item) => item.key)).toEqual(all.map((item) => item.key));
      for (const [index, item] of all.entries()) {
        const rest = await collect(store.list(item.cursor));
        expect(rest.map((next) => next.key)).toEqual(all.slice(index + 1).map((next) => next.key));
      }
    });

    it('deletes a blob, and ignores a missing one', async () => {
      const store = await make();
      await store.putIfAbsent(hash('a'), bytes(1));
      await store.delete(hash('a'));
      await store.delete(hash('a'));
      expect(await store.get(hash('a'))).toBe(null);
      expect(await collect(store.list())).toEqual([]);
      expect(await store.putIfAbsent(hash('a'), bytes(2))).toBe('created');
    });

    it('refuses a malformed hash', async () => {
      const store = await make();
      for (const bad of MALFORMED) {
        await expectPortError(expect, () => store.get(bad), 'invalid');
        await expectPortError(expect, () => store.has(bad), 'invalid');
        await expectPortError(expect, () => store.putIfAbsent(bad, bytes(1)), 'invalid');
        await expectPortError(expect, () => store.delete(bad), 'invalid');
      }
      expect(await collect(store.list())).toEqual([]);
    });
  });
}
