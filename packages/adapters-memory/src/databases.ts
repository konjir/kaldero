import { assertDatabaseName, PortError, type Databases } from '@starter/core';
import { openMemorySqlDriver } from './sql-driver.ts';

/**
 * Databases that live as long as this object. Each is real SQLite in memory. What a database
 * holds is kept when it is closed and given back when it is opened again, as a file would.
 */
export function memoryDatabases(): Databases {
  const closed = new Map<string, Uint8Array>();
  return {
    async open(name, snapshot) {
      assertDatabaseName(name);
      if (snapshot !== undefined && closed.has(name)) throw new PortError('invalid', 'A snapshot can only be opened as a new database.');
      const driver = await openMemorySqlDriver(snapshot ?? closed.get(name));
      closed.set(name, snapshot ?? closed.get(name) ?? new Uint8Array());
      return {
        ...driver,
        async close() {
          // Only if it wasn't deleted while open.
          if (closed.has(name)) closed.set(name, await driver.snapshot());
          await driver.close();
        },
      };
    },
    delete(name) {
      assertDatabaseName(name);
      closed.delete(name);
      return Promise.resolve();
    },
    names: () => Promise.resolve([...closed.keys()].toSorted()),
  };
}
