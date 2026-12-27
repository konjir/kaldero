import type { Clock, Hasher, IdGenerator } from '@starter/core';
import { bytes, type Factory, type TestApi } from './test-api.ts';

export function clockContract(make: Factory<Clock>, { describe, it, expect }: TestApi): void {
  describe('Clock contract', () => {
    it('tells the time as whole milliseconds since the epoch', async () => {
      const clock = await make();
      const now = clock.now();
      expect(Number.isSafeInteger(now)).toBe(true);
      expect(now >= 0).toBe(true);
    });
  });
}

export function idGeneratorContract(make: Factory<IdGenerator>, { describe, it, expect }: TestApi): void {
  describe('IdGenerator contract', () => {
    it('never repeats an ID', async () => {
      const ids = await make();
      const seen = new Set(Array.from({ length: 10_000 }, () => ids.next()));
      expect(seen.size).toBe(10_000);
    });

    it('makes IDs that are safe in a file name and a URL', async () => {
      const ids = await make();
      for (let count = 0; count < 100; count += 1) expect(/^[A-Za-z0-9_-]{1,64}$/.test(ids.next())).toBe(true);
    });

    it('does not repeat the IDs of another generator', async () => {
      const [one, other] = [await make(), await make()];
      const seen = new Set([...Array.from({ length: 1000 }, () => one.next()), ...Array.from({ length: 1000 }, () => other.next())]);
      expect(seen.size).toBe(2000);
    });
  });
}

export function hasherContract(make: Factory<Hasher>, { describe, it, expect }: TestApi): void {
  describe('Hasher contract', () => {
    it('computes SHA-256 as lowercase hex', async () => {
      const hasher = await make();
      expect(await hasher.sha256(bytes())).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
      expect(await hasher.sha256(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    });

    it('hashes only the bytes it is given, not the buffer around them', async () => {
      const hasher = await make();
      const view = new Uint8Array(new TextEncoder().encode('xxabcxx').buffer, 2, 3);
      expect(await hasher.sha256(view)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    });
  });
}
