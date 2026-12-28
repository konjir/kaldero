// The storage worker: the one place in a tab that touches OPFS. It holds the SQLite databases
// and the blob files, because the fast, widely supported OPFS file API (synchronous access
// handles) exists only in dedicated workers.
import sqlite3InitModule, { type Database, type SAHPoolUtil, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { assertBlobHash, createMutex, PortError, type PortErrorCode, type SqlRow, type SqlValue } from '@starter/core';
import { sqliteErrorCode } from '@starter/storage-sqlite';
import type { Reply, Request } from './protocol.ts';

const POOL = 'sqlite-pool';
const NAME = /^[A-Za-z0-9._-]+$/;
const HEADER = 8;

function assertName(name: string): void {
  if (!NAME.test(name) || name === '.' || name === '..') throw new PortError('invalid', 'A storage name is letters, digits, ".", "_" or "-".');
}

// ---- SQLite, in OPFS through the "opfs-sahpool" VFS -------------------------------------------

interface Sqlite {
  readonly sqlite3: Sqlite3Static;
  readonly pool: SAHPoolUtil;
}

let starting: Promise<Sqlite> | undefined;

/**
 * Only one worker per origin can hold the pool's files, so this waits for a Web Lock first and
 * keeps it for as long as the worker lives. A second tab's worker waits here until the first
 * tab closes. The app decides what a waiting tab shows.
 */
function sqlite(): Promise<Sqlite> {
  starting ??= (async () => {
    await new Promise<void>((held) => {
      void navigator.locks.request(POOL, () => {
        held();
        return new Promise(() => undefined);
      });
    });
    try {
      const sqlite3 = await sqlite3InitModule();
      // SQLite's JavaScript layer logs failing SQL, which can hold user data. Logs never contain user data.
      sqlite3.config.warn = () => undefined;
      const pool = await sqlite3.installOpfsSAHPoolVfs({ name: POOL, initialCapacity: 8 });
      return { sqlite3, pool };
    } catch (error) {
      throw new PortError('unavailable', 'This browser can’t store the app’s data here. Private windows and some older browsers can’t.', { cause: error });
    }
  })();
  return starting;
}

const databases = new Map<number, Database>();
let lastHandle = 0;
const fileOf = (name: string): string => (assertName(name), `/${name}.sqlite`);

function database(handle: number): Database {
  const db = databases.get(handle);
  if (db === undefined) throw new PortError('closed', 'The database connection is closed.');
  return db;
}

function rows(db: Database, sql: string, params: readonly SqlValue[]): SqlRow[] {
  return db.exec({ sql, ...(params.length > 0 ? { bind: [...params] } : {}), rowMode: 'object', returnValue: 'resultRows' }) as SqlRow[];
}

// ---- Blobs, as OPFS files ---------------------------------------------------------------------

/** blobs/<store>/<first two characters of the hash>/, or null when it doesn't exist and isn't to be created. */
async function blobFolder(store: string, hash: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  assertName(store);
  assertBlobHash(hash);
  let folder = await navigator.storage.getDirectory();
  for (const name of ['blobs', store, hash.slice(0, 2)]) {
    try {
      folder = await folder.getDirectoryHandle(name, { create });
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }
  return folder;
}

const isNotFound = (error: unknown): boolean => error instanceof DOMException && error.name === 'NotFoundError';

/**
 * A blob file is its length (8 bytes) followed by its bytes. OPFS has no widely supported
 * rename, so a blob can't be written under a temporary name and moved into place. The length
 * makes a write that was cut short detectable instead: such a file counts as missing.
 */
async function readBlob(folder: FileSystemDirectoryHandle | null, hash: string): Promise<Uint8Array | null> {
  if (folder === null) return null;
  let file: FileSystemFileHandle;
  try {
    file = await folder.getFileHandle(hash);
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
  const access = await file.createSyncAccessHandle();
  try {
    const size = access.getSize();
    if (size < HEADER) return null;
    const header = new DataView(new ArrayBuffer(HEADER));
    access.read(header, { at: 0 });
    const length = Number(header.getBigUint64(0, true));
    if (size !== HEADER + length) return null;
    const bytes = new Uint8Array(length);
    access.read(bytes, { at: HEADER });
    return bytes;
  } finally {
    access.close();
  }
}

async function writeBlob(folder: FileSystemDirectoryHandle, hash: string, bytes: Uint8Array): Promise<void> {
  const access = await (await folder.getFileHandle(hash, { create: true })).createSyncAccessHandle();
  try {
    const header = new DataView(new ArrayBuffer(HEADER));
    header.setBigUint64(0, BigInt(bytes.byteLength), true);
    access.truncate(0);
    access.write(header, { at: 0 });
    access.write(bytes, { at: HEADER });
    access.flush();
  } finally {
    access.close();
  }
}

async function removeEntry(folder: FileSystemDirectoryHandle | null, name: string, recursive = false): Promise<void> {
  try {
    await folder?.removeEntry(name, { recursive });
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
}

async function listBlobs(store: string): Promise<string[]> {
  assertName(store);
  const hashes: string[] = [];
  try {
    const root = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('blobs')).getDirectoryHandle(store);
    for await (const shard of root.values()) {
      if (shard.kind !== 'directory') continue;
      for await (const name of (shard as FileSystemDirectoryHandle).keys()) hashes.push(name);
    }
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  return hashes.toSorted();
}

// ---- Requests ---------------------------------------------------------------------------------

async function perform(request: Request): Promise<unknown> {
  switch (request.op) {
    case 'sql.open': {
      const { pool } = await sqlite();
      const file = fileOf(request.name);
      if (request.snapshot !== undefined && request.snapshot.byteLength > 0) {
        if (pool.getFileNames().includes(file)) throw new PortError('invalid', 'A snapshot can only be opened as a new database.');
        await pool.importDb(file, request.snapshot);
      }
      // Each database needs a slot in the pool for its file and for its journal.
      await pool.reserveMinimumCapacity(pool.getFileCount() + 4);
      lastHandle += 1;
      databases.set(lastHandle, new pool.OpfsSAHPoolDb(file));
      return lastHandle;
    }
    case 'sql.run': {
      const db = database(request.db);
      rows(db, request.sql, request.params);
      return db.changes();
    }
    case 'sql.all':
      return rows(database(request.db), request.sql, request.params);
    case 'sql.exec':
      database(request.db).exec(request.sql);
      return undefined;
    case 'sql.serialize':
      return (await sqlite()).sqlite3.capi.sqlite3_js_db_export(database(request.db));
    case 'sql.close':
      databases.get(request.db)?.close();
      databases.delete(request.db);
      return undefined;
    case 'sql.names': {
      const names = (await sqlite()).pool.getFileNames();
      return names.filter((name) => name.endsWith('.sqlite')).map((name) => name.slice(1, -'.sqlite'.length));
    }
    case 'sql.delete': {
      const { pool } = await sqlite();
      for (const suffix of ['', '-journal', '-wal']) pool.unlink(`${fileOf(request.name)}${suffix}`);
      return undefined;
    }
    case 'blob.list':
      return listBlobs(request.store);
    case 'blob.get':
      return readBlob(await blobFolder(request.store, request.hash, false), request.hash);
    case 'blob.has':
      return (await readBlob(await blobFolder(request.store, request.hash, false), request.hash)) !== null;
    case 'blob.put': {
      const folder = (await blobFolder(request.store, request.hash, true))!;
      if ((await readBlob(folder, request.hash)) !== null) return 'exists';
      await writeBlob(folder, request.hash, request.bytes);
      return 'created';
    }
    case 'blob.delete':
      await removeEntry(await blobFolder(request.store, request.hash, false), request.hash);
      return undefined;
    case 'blob.clear': {
      assertName(request.store);
      const root = await navigator.storage.getDirectory();
      await removeEntry(await root.getDirectoryHandle('blobs', { create: true }), request.store, true);
      return undefined;
    }
  }
}

async function errorCode(error: unknown): Promise<PortErrorCode> {
  if (error instanceof PortError) return error.code;
  if (starting !== undefined) {
    const loaded = await starting.catch(() => undefined);
    if (loaded !== undefined && error instanceof loaded.sqlite3.SQLite3Error) return sqliteErrorCode(error.resultCode);
  }
  if (error instanceof DOMException) return ['QuotaExceededError', 'NoModificationAllowedError', 'InvalidStateError'].includes(error.name) ? 'unavailable' : 'unknown';
  return 'unknown';
}

// One request at a time, in the order they arrive: a file allows only one access handle, and
// SQLite's connection is not re-entrant.
const oneAtATime = createMutex();

const reply = (message: Reply): void => postMessage(message);

addEventListener('message', (event: MessageEvent<Request & { id: number }>) => {
  const { id, ...request } = event.data;
  void oneAtATime(() => perform(request as Request)).then(
    (value) => reply({ id, ok: true, value }),
    async (error: unknown) => reply({ id, ok: false, code: await errorCode(error), message: error instanceof Error ? error.message : String(error) }),
  );
});
