// The real Clock, IdGenerator and Hasher, and the device every shell starts on them. They need
// only web-standard APIs (Date, Web Crypto), so the same code serves the browser, Node, Bun
// and Electron.
import { assertRemotePath, assertRemotePrefix, PortError, type Clock, type Device, type Hasher, type IdGenerator, type PortErrorCode, type RemoteApi, type RemoteStore } from '@konjir/core';
import { openDevice, type DeviceStorage, type Schema } from '@konjir/storage-sqlite';

export const systemClock: Clock = { now: () => Date.now() };

const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * UUID version 7: 48 bits of time, then 74 random bits. IDs made later sort later, which keeps
 * SQLite's primary-key index compact, and two devices never need to coordinate.
 */
export function randomIdGenerator(clock: Clock = systemClock): IdGenerator {
  return {
    next() {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const now = clock.now();
      for (let index = 0; index < 6; index += 1) bytes[index] = Math.floor(now / 2 ** (8 * (5 - index))) % 256;
      bytes[6] = (bytes[6]! & 0x0f) | 0x70;
      bytes[8] = (bytes[8]! & 0x3f) | 0x80;
      const id = hex(bytes);
      return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
    },
  };
}

export const webCryptoHasher: Hasher = {
  // The cast only narrows the buffer type: Web Crypto's typings exclude shared memory, which blobs never use.
  sha256: async (bytes) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))),
};

/**
 * Starts a device on a platform's storage: `nodeStorage(folder)`, `webStorage()`, or any other
 * that passes `sqliteDeviceContract`. This one call is what a shell's composition root chooses
 * its data with, so swapping the platform is swapping its second argument.
 */
export const startDevice = (schema: Schema, storage: DeviceStorage): Promise<Device> => openDevice({ schema, storage, hasher: webCryptoHasher, clock: systemClock, ids: randomIdGenerator() });

const PORT_ERROR_CODES: readonly string[] = ['invalid', 'constraint', 'closed', 'read-only', 'unavailable', 'unknown'] satisfies PortErrorCode[];

/** A call's failure as the `PortError` a port's caller expects. The server's own failures keep their code. */
async function asPort<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    const { name, code, message } = error as { name?: unknown; code?: unknown; message?: unknown };
    const known = name === 'PortError' && typeof code === 'string' && PORT_ERROR_CODES.includes(code);
    throw new PortError(known ? (code as PortErrorCode) : 'unknown', typeof message === 'string' ? message : 'The server failed.', { cause: error });
  }
}

/**
 * The app's own server as a remote: the signed-in person's files there, through the server's
 * `remote` module. Give it that module's client, `createClient<ServerApi>(…).remote`, and
 * devices sync through the server as they would through a folder.
 */
export function serverRemoteStore(remote: RemoteApi, { pageSize }: { readonly pageSize?: number } = {}): RemoteStore {
  return {
    async *list(prefix, after) {
      assertRemotePrefix(prefix);
      let from = after;
      for (;;) {
        const { items, more } = await asPort(remote.list({ prefix, after: from, limit: pageSize }));
        yield* items;
        from = items.at(-1)?.cursor;
        if (!more || from === undefined) return;
      }
    },
    async get(path) {
      assertRemotePath(path);
      return (await asPort(remote.get({ path }))).file;
    },
    async createIfAbsent(path, bytes) {
      assertRemotePath(path);
      return asPort(remote.createIfAbsent({ path, file: bytes }));
    },
    async delete(path) {
      assertRemotePath(path);
      await asPort(remote.delete({ path }));
    },
  };
}
