import { describe, expect, it } from 'bun:test';
import { startMemoryApp } from '../src/index.ts';

describe('the app on in-memory adapters', () => {
  it('starts with one space that can be written, and finds it again after a restart', async () => {
    const first = await startMemoryApp();
    const status = await first.api.storage.status();
    expect(status.writable).toBe(true);
    await first.close();

    const second = await startMemoryApp(first.storage);
    expect((await second.api.storage.status()).spaceId).toBe(status.spaceId);
    await second.close();
  });
});
