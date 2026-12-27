import { assertDatabaseName, PortError, type Databases } from '@starter/core';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { openNodeSqlDriver } from './sql-driver.ts';

const EXTENSION = '.sqlite';

/** SQLite databases as files in one folder: `<folder>/<name>.sqlite`. */
export function nodeDatabases(folder: string): Databases {
  const fileOf = (name: string): string => {
    assertDatabaseName(name);
    return join(folder, `${name}${EXTENSION}`);
  };
  return {
    async open(name, snapshot) {
      try {
        return await openNodeSqlDriver(fileOf(name), snapshot);
      } catch (error) {
        if ((error as { code?: unknown } | null)?.code === 'EEXIST') throw new PortError('invalid', 'A snapshot can only be opened as a new database.', { cause: error });
        throw error;
      }
    },
    async delete(name) {
      // SQLite may leave these beside a database, depending on its journal mode.
      for (const suffix of ['', '-journal', '-wal', '-shm']) await rm(`${fileOf(name)}${suffix}`, { force: true });
    },
    async names() {
      const files = await readdir(folder).catch((error: unknown) => {
        if ((error as { code?: unknown } | null)?.code === 'ENOENT') return [];
        throw error;
      });
      return files.filter((file) => file.endsWith(EXTENSION)).map((file) => file.slice(0, -EXTENSION.length)).toSorted();
    },
  };
}
