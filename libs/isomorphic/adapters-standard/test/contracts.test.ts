import { clockContract, hasherContract, idGeneratorContract } from '@konjir/contracts';
import { describe, expect, it } from 'bun:test';
import { randomIdGenerator, systemClock, webCryptoHasher } from '../src/index.ts';

const runner = { describe, it, expect };

clockContract(() => systemClock, runner);
idGeneratorContract(() => randomIdGenerator(), runner);
hasherContract(() => webCryptoHasher, runner);

// `serverRemoteStore` passes `remoteStoreContract` where its server is: in apps/server, over HTTP.

describe('randomIdGenerator', () => {
  it('makes IDs that sort by the time they were made', () => {
    let now = 1_800_000_000_000;
    const ids = randomIdGenerator({ now: () => now });
    const earlier = ids.next();
    now += 1;
    const later = ids.next();
    expect(earlier < later).toBe(true);
    expect(earlier).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
