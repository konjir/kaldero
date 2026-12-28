import { memorySharing, memoryStorage } from '@starter/adapters-memory';
import { share } from '@starter/starter-client-api';
import { describe, expect, it } from 'bun:test';
import { startMemoryApp } from '../src/index.ts';

describe('several copies of the app on one device', () => {
  it('serves every copy from the one that holds the data, and hands over when that one closes', async () => {
    const another = memorySharing();
    const storage = memoryStorage();
    let starts = 0;
    const copy = () =>
      share(() => {
        starts += 1;
        return startMemoryApp(storage);
      }, another());

    const first = copy();
    const second = copy();
    const status = await first.api.storage.status();
    expect(await second.api.storage.status()).toEqual(status);
    expect(starts).toBe(1);

    // Bytes cross from one copy to the other, both ways.
    const file = await second.api.storage.exportData();
    expect(file instanceof Uint8Array).toBe(true);
    expect(await second.api.storage.importData(file)).toEqual({ changes: 0, blobs: 0, held: 0, switchedSpace: false });
    // A failure crosses with its code.
    await expect(second.api.storage.importData(Uint8Array.of(1, 2, 3))).rejects.toMatchObject({ name: 'SyncError', code: 'unsupported-format' });

    await first.close();
    expect((await second.api.storage.status()).spaceId).toBe(status.spaceId);
    expect(starts).toBe(2);
    await second.close();
  });

  it('checks another copy’s call like any call from outside', async () => {
    const another = memorySharing();
    const holder = share(() => startMemoryApp(), another());
    await holder.api.storage.status();

    const stranger = another();
    await stranger.join(() => () => Promise.reject(new Error('the stranger never holds')));
    const unknown = { ok: false, error: { name: 'ApiError', code: 'unknown-method', message: 'There is no such method.' } };
    for (const request of [{ method: 'storage.drop', args: [] }, { method: 'constructor.constructor', args: [] }, 'not a call', null, 42]) expect(await stranger.ask(request)).toEqual(unknown);
    expect(await stranger.ask({ method: 'storage.importData', args: ['not bytes'] })).toEqual({ ok: false, error: { name: 'ApiError', code: 'invalid-arguments', message: 'The arguments of storage.importData are not valid.' } });
    await stranger.leave();
    await holder.close();
  });

  it('tells a copy that the holder could not start, and why', async () => {
    const another = memorySharing();
    const holder = share(() => Promise.reject(Object.assign(new Error('The disk is not there.'), { name: 'PortError', code: 'unavailable' })), another());
    const follower = share(() => startMemoryApp(), another());
    for (const copy of [holder, follower]) await expect(copy.api.storage.status()).rejects.toMatchObject({ name: 'PortError', code: 'unavailable', message: 'The disk is not there.' });
    await follower.close();
    await holder.close();
  });
});
