import { memorySharing, memoryStorage } from '@konjir/adapters-memory';
import { createClient, share, type Started } from '@konjir/client-api';
import { deviceOwner } from '@konjir/core';
import type { Api } from '@konjir/starter-core';
import { describe, expect, it } from 'bun:test';
import { startMemoryApp } from '../src/index.ts';

/** One copy of the app, and the API as its UI has it. */
function copyOf(start: () => Promise<Started>, sharing: Parameters<typeof share>[1]) {
  const { handle, close } = share(start, sharing);
  return { api: createClient<Api>((method, input) => handle(method, input, deviceOwner)), close };
}

describe('several copies of the app on one device', () => {
  it('serves every copy from the one that holds the data, and hands over when that one closes', async () => {
    const another = memorySharing();
    const storage = memoryStorage();
    let starts = 0;
    const copy = () =>
      copyOf(() => {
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
    expect(await second.api.storage.importData({ file })).toEqual({ changes: 0, blobs: 0, held: 0, switchedSpace: false });
    // A failure crosses with its code.
    await expect(second.api.storage.importData({ file: Uint8Array.of(1, 2, 3) })).rejects.toMatchObject({ name: 'SyncError', code: 'unsupported-format' });

    await first.close();
    expect((await second.api.storage.status()).spaceId).toBe(status.spaceId);
    expect(starts).toBe(2);
    await second.close();
  });

  it('checks another copy’s call like any call from outside', async () => {
    const another = memorySharing();
    const holder = copyOf(() => startMemoryApp(), another());
    await holder.api.storage.status();

    // What one copy asks another is a JSON-RPC request.
    const stranger = another();
    await stranger.join(() => () => Promise.reject(new Error('the stranger never holds')));
    const ask = (method: unknown, params?: unknown): Promise<unknown> => stranger.ask({ jsonrpc: '2.0', id: 1, method, params });
    expect(await ask('storage.status')).toMatchObject({ jsonrpc: '2.0', id: 1, result: { writable: true } });
    for (const method of ['storage.drop', 'constructor.constructor', 42]) expect(await ask(method, {})).toEqual({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'There is no such method.', data: { name: 'ApiError', code: 'unknown-method' } } });
    expect(await ask('storage.importData', { file: 'not bytes' })).toEqual({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'The input of storage.importData is not valid: file.', data: { name: 'ApiError', code: 'invalid-input' } } });
    for (const request of ['not a call', null, 42, { method: 'storage.status' }]) expect(await stranger.ask(request)).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'This is not a JSON-RPC 2.0 request.' } });
    await stranger.leave();
    await holder.close();
  });

  it('tells a copy that the holder could not start, and why', async () => {
    const another = memorySharing();
    const holder = copyOf(() => Promise.reject(Object.assign(new Error('The disk is not there.'), { name: 'PortError', code: 'unavailable' })), another());
    const follower = copyOf(() => startMemoryApp(), another());
    for (const copy of [holder, follower]) await expect(copy.api.storage.status()).rejects.toMatchObject({ name: 'PortError', code: 'unavailable', message: 'The disk is not there.' });
    await follower.close();
    await holder.close();
  });
});
