import { describe, expect, it } from 'bun:test';
import { PortError, storageApi, type StorageApi } from '@starter/core';
import { ApiError, createClient as clientFor, createHandler as handlerFor, listArguments, storageMethods, type MethodName, type Reply } from '../src/index.ts';

/** The smallest API there is: the storage use cases, which every app has. */
interface ClientApi {
  storage: StorageApi;
}
const createHandler = (api: ClientApi) => handlerFor<ClientApi>(storageMethods, api);
const createClient = (send: (method: MethodName<ClientApi>, args: readonly unknown[]) => Promise<Reply>) => clientFor<ClientApi>(storageMethods, send);

const status = { persistent: true, usedBytes: 10, availableBytes: null, spaceId: 'home', deviceId: 'phone', writable: true };

function fakeApi(calls: unknown[][] = []): ClientApi {
  return { storage: fakeStorage(calls) };
}

function fakeStorage(calls: unknown[][]): ClientApi['storage'] {
  return {
      status: () => Promise.resolve(status),
      persist: () => Promise.reject(new PortError('unavailable', 'The disk is not there.')),
      exportData: () => Promise.resolve(Uint8Array.of(1, 2, 3)),
      importData(file) {
        calls.push([file]);
        return Promise.resolve({ changes: file.byteLength, blobs: 0, held: 0, switchedSpace: false });
      },
  };
}

describe('client API over a transport', () => {
  it('lists every storage use case, and no other', () => {
    // The ports are never touched: only the shape of the API is read.
    const real = Object.keys(storageApi({ sessions: undefined as never, storageInfo: undefined as never })).map((name) => `storage.${name}`);
    expect(Object.keys(storageMethods).toSorted()).toEqual(real.toSorted());
  });

  it('gives the same answers through a transport as directly', async () => {
    const calls: unknown[][] = [];
    const handle = createHandler(fakeApi(calls));
    // The transport here is a copy, as a process boundary would make.
    const client = createClient(async (method, args) => structuredClone(await handle(method, structuredClone(args))));

    expect(await client.storage.status()).toEqual(status);
    expect(Array.from(await client.storage.exportData())).toEqual([1, 2, 3]);
    expect(await client.storage.importData(Uint8Array.of(9, 9))).toEqual({ changes: 2, blobs: 0, held: 0, switchedSpace: false });
    expect(calls.length).toBe(1);
    expect(Object.getPrototypeOf(client.storage)).toBe(Object.prototype);
  });

  it('brings a failure back with its kind, code and message, and no more', async () => {
    const handle = createHandler(fakeApi());
    const reply = await handle('storage.persist', []);
    expect(reply).toEqual({ ok: false, error: { name: 'PortError', code: 'unavailable', message: 'The disk is not there.' } });

    const client = createClient(handle);
    const thrown = await client.storage.persist().catch((error: unknown) => error);
    expect(thrown instanceof ApiError).toBe(true);
    expect([(thrown as ApiError).name, (thrown as ApiError).code, (thrown as ApiError).message]).toEqual(['PortError', 'unavailable', 'The disk is not there.']);
  });

  it('runs nothing for a method it does not know', async () => {
    const calls: unknown[][] = [];
    const handle = createHandler(fakeApi(calls));
    for (const method of ['storage.drop', 'storage', 'status', '', 'storage.status.extra', '__proto__.toString', 'constructor.constructor', 'storage.toString', 'toString', 42, null, undefined, ['storage.status'], { method: 'storage.status' }]) {
      expect(await handle(method, [])).toEqual({ ok: false, error: { name: 'ApiError', code: 'unknown-method', message: 'There is no such method.' } });
    }
    expect(calls).toEqual([]);
  });

  it('runs nothing when the arguments do not match, and does not repeat them in the reply', async () => {
    const calls: unknown[][] = [];
    const handle = createHandler(fakeApi(calls));
    const secret = 'what the person typed';
    for (const [method, args] of [
      ['storage.importData', []],
      ['storage.importData', [secret]],
      ['storage.importData', [[1, 2, 3]]],
      ['storage.importData', [{ byteLength: 3 }]],
      ['storage.importData', [Uint8Array.of(1), secret]],
      ['storage.importData', Uint8Array.of(1)],
      ['storage.importData', secret],
      ['storage.importData', null],
      ['storage.importData', undefined],
      ['storage.status', [secret]],
      ['storage.status', { length: 0 }],
    ] as const) {
      const reply = await handle(method, args);
      expect(reply).toEqual({ ok: false, error: { name: 'ApiError', code: 'invalid-arguments', message: `The arguments of ${method} are not valid.` } });
    }
    expect(calls).toEqual([]);
  });

  it('accepts a list query or none, and refuses anything else', () => {
    const schema = listArguments<{ id: string; title: string }>();
    for (const good of [[], [undefined], [{}], [{ limit: 5, after: 'x', where: { title: { startsWith: 'a' } }, orderBy: [{ field: 'title', direction: 'desc' }] }]]) expect(schema.safeParse(good).success).toBe(true);
    for (const bad of [[{ limit: '5' }], [{ unknown: 1 }], [{ orderBy: [{ field: 'title', direction: 'sideways' }] }], [{}, {}], ['all'], null]) expect(schema.safeParse(bad).success).toBe(false);
  });

  it('never throws, whatever the API throws', async () => {
    const api = fakeApi();
    api.storage.status = () => Promise.reject('just a string');
    api.storage.exportData = () => {
      throw new TypeError('thrown before any promise');
    };
    const handle = createHandler(api);
    expect(await handle('storage.status', [])).toEqual({ ok: false, error: { name: 'Error', code: null, message: 'Something went wrong.' } });
    expect(await handle('storage.exportData', [])).toEqual({ ok: false, error: { name: 'TypeError', code: null, message: 'thrown before any promise' } });
  });
});
