import sqlite3InitModule, { type Database, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import type { SqlDriver, SqlRow, SqlValue } from '@starter/core';
import { createSqlDriver, sqliteErrorCode, type SqlConnection } from '@starter/storage-sqlite';

let loading: Promise<Sqlite3Static> | undefined;

/**
 * A real SQLite database held in memory: the same SQLite WebAssembly build the web app uses,
 * without a file. A hand-written fake would not behave like SQLite, so this isn't one.
 * It runs anywhere WebAssembly does, including `bun test`.
 */
export async function openMemorySqlDriver(snapshot?: Uint8Array): Promise<SqlDriver> {
  loading ??= sqlite3InitModule().then(quiet);
  const sqlite3 = await loading;
  const db = new sqlite3.oo1.DB(':memory:');
  if (snapshot !== undefined && snapshot.byteLength > 0) deserialize(sqlite3, db, snapshot);
  return createSqlDriver(wasmConnection(sqlite3, db));
}

/** Loads the bytes of a SQLite file into an open in-memory database. SQLite takes ownership of the copy. */
function deserialize(sqlite3: Sqlite3Static, db: Database, snapshot: Uint8Array): void {
  const { capi, wasm } = sqlite3;
  const pointer = wasm.allocFromTypedArray(snapshot);
  const flags = capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE;
  db.checkRc(capi.sqlite3_deserialize(db, 'main', pointer, snapshot.byteLength, snapshot.byteLength, flags));
}

/**
 * SQLite's JavaScript layer warns on the console when a statement fails, and quotes the SQL,
 * which can hold user data. Logs never contain user data, so the warning is turned off.
 * The failure still reaches the caller as a PortError.
 */
function quiet(sqlite3: Sqlite3Static): Sqlite3Static {
  sqlite3.config.warn = () => undefined;
  return sqlite3;
}

function wasmConnection(sqlite3: Sqlite3Static, db: Database): SqlConnection {
  const rows = (sql: string, params: readonly SqlValue[]): SqlRow[] =>
    db.exec({ sql, ...(params.length > 0 ? { bind: [...params] } : {}), rowMode: 'object', returnValue: 'resultRows' }) as SqlRow[];
  return {
    run(sql, params) {
      rows(sql, params);
      return db.changes();
    },
    all: rows,
    exec(sql) {
      db.exec(sql);
    },
    serialize: () => sqlite3.capi.sqlite3_js_db_export(db),
    close() {
      db.close();
    },
    errorCode: (error) => (error instanceof sqlite3.SQLite3Error ? sqliteErrorCode(error.resultCode) : 'unknown'),
  };
}
