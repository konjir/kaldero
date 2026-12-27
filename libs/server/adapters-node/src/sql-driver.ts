import type { SqlDriver, SqlRow } from '@starter/core';
import { createSqlDriver, sqliteErrorCode, type SqlConnection } from '@starter/storage-sqlite';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

/**
 * A SQLite database in a file, through the SQLite built into Node (and so into Electron's
 * main process). No native module to compile or package.
 *
 * `snapshot` puts the bytes of an earlier `snapshot()` in the file first; it is refused if the
 * file already exists, so that it can never replace a database.
 */
export async function openNodeSqlDriver(file: string, snapshot?: Uint8Array): Promise<SqlDriver> {
  await mkdir(dirname(file), { recursive: true });
  if (snapshot !== undefined && snapshot.byteLength > 0) await writeFile(file, snapshot, { flag: 'wx' });
  return createSqlDriver(nodeConnection(new DatabaseSync(file), file));
}

function nodeConnection(db: DatabaseSync, file: string): SqlConnection {
  return {
    run: (sql, params) => Number(db.prepare(sql).run(...params).changes),
    // Rows come back with no prototype. Copying them makes ordinary objects, like every other driver's.
    all: (sql, params) => db.prepare(sql).all(...params).map((row) => ({ ...row }) as SqlRow),
    exec: (sql) => db.exec(sql),
    async serialize() {
      // SQLite's online backup gives a consistent copy even while the database is in use.
      const copy = `${file}.snapshot-${process.pid}-${Date.now()}`;
      try {
        await backup(db, copy);
        return new Uint8Array(await readFile(copy));
      } finally {
        await rm(copy, { force: true });
      }
    },
    close: () => db.close(),
    errorCode(error) {
      const errcode = (error as { errcode?: unknown } | null)?.errcode;
      return typeof errcode === 'number' ? sqliteErrorCode(errcode) : 'unknown';
    },
  };
}

