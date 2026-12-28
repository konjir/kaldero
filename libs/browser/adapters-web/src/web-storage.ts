import { assertBlobHash, assertDatabaseName, PortError, type BlobStore, type Databases, type SqlRow } from '@starter/core';
import { createSqlDriver, type DeviceStorage } from '@starter/storage-sqlite';
import type { Reply, Request } from './protocol.ts';
import { webStorageInfo } from './storage-info.ts';

/** The browser's storage for this origin: SQLite databases and blob stores, all in OPFS. */
export interface WebStorage {
  /** SQLite databases in OPFS. The first call waits while another tab holds the storage. */
  readonly databases: Databases;
  /** The blob store with this name. One per space. */
  blobStore(name: string): BlobStore;
  deleteBlobStore(name: string): Promise<void>;
  /** Stops the worker. That closes every database and lets another tab take the storage. */
  close(): void;
}

/** Starts the storage worker. Bundlers find the worker's code through this exact `new URL` form. */
export function createStorageWorker(): Worker {
  return new Worker(new URL('./storage-worker.ts', import.meta.url), { type: 'module', name: 'storage' });
}

export function connectWebStorage(worker: Worker = createStorageWorker()): WebStorage {
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: PortError): void }>();
  let lastId = 0;
  let closed = false;

  worker.addEventListener('message', (event: MessageEvent<Reply>) => {
    const reply = event.data;
    const call = waiting.get(reply.id);
    waiting.delete(reply.id);
    if (reply.ok) call?.resolve(reply.value);
    else call?.reject(new PortError(reply.code, reply.message));
  });
  worker.addEventListener('error', () => {
    for (const call of waiting.values()) call.reject(new PortError('unavailable', 'The storage worker stopped.'));
    waiting.clear();
  });

  const ask = <T>(request: Request): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (closed) return reject(new PortError('closed', 'The storage is closed.'));
      lastId += 1;
      waiting.set(lastId, { resolve: resolve as (value: unknown) => void, reject });
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a Worker's postMessage takes no origin
      worker.postMessage({ id: lastId, ...request });
    });
  /** Refuses a malformed hash here, before it costs a trip to the worker. */
  const askAbout = <T>(hash: string, request: Request): Promise<T> => {
    try {
      assertBlobHash(hash);
    } catch (error) {
      return Promise.reject(error as PortError);
    }
    return ask<T>(request);
  };

  /** Refuses a bad name here, with the same error on every platform. */
  const named = async <T>(name: string, request: Request): Promise<T> => {
    assertDatabaseName(name);
    return ask<T>(request);
  };

  const databases: Databases = {
    async open(name, snapshot) {
      const db = await named<number>(name, { op: 'sql.open', name, ...(snapshot === undefined ? {} : { snapshot }) });
      return createSqlDriver({
        run: (sql, params) => ask<number>({ op: 'sql.run', db, sql, params }),
        all: (sql, params) => ask<SqlRow[]>({ op: 'sql.all', db, sql, params }),
        exec: (sql) => ask<void>({ op: 'sql.exec', db, sql }),
        serialize: () => ask<Uint8Array>({ op: 'sql.serialize', db }),
        close: () => ask<void>({ op: 'sql.close', db }),
        // The worker has already turned every failure into a PortError code.
        errorCode: () => 'unknown',
      });
    },
    names: async () => (await ask<string[]>({ op: 'sql.names' })).toSorted(),
    delete: (name) => named(name, { op: 'sql.delete', name }),
  };

  return {
    databases,
    blobStore(store) {
      return {
        async *list(after) {
          for (const key of await ask<string[]>({ op: 'blob.list', store })) if (after === undefined || key > after) yield { key, cursor: key };
        },
        get: (hash) => askAbout(hash, { op: 'blob.get', store, hash }),
        putIfAbsent: (hash, bytes) => askAbout(hash, { op: 'blob.put', store, hash, bytes }),
        has: (hash) => askAbout(hash, { op: 'blob.has', store, hash }),
        delete: (hash) => askAbout(hash, { op: 'blob.delete', store, hash }),
      };
    },
    deleteBlobStore: (store) => ask({ op: 'blob.clear', store }),
    close() {
      closed = true;
      worker.terminate();
      for (const call of waiting.values()) call.reject(new PortError('closed', 'The storage is closed.'));
      waiting.clear();
    },
  };
}

/**
 * A device's data in this origin's browser storage. Only one tab at a time can hold it: a
 * second waits until the first closes it. Closing stops the worker.
 */
export function webStorage(worker?: Worker): DeviceStorage {
  const { databases, blobStore, close } = connectWebStorage(worker);
  return { databases, blobStore, storageInfo: webStorageInfo(), close };
}
