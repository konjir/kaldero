import { PortError } from './errors.ts';
import type { SqlDriver } from './sql-driver.ts';

/** This app's SQLite databases on this device, by name. Each space has its own. */
export interface Databases {
  /**
   * Opens the database with this name, creating it if needed. With a snapshot, the name must
   * be new, so that a snapshot can never replace a database: `invalid` otherwise.
   */
  open(name: string, snapshot?: Uint8Array): Promise<SqlDriver>;
  /** Deletes a database that is closed. Deleting one that doesn't exist does nothing. */
  delete(name: string): Promise<void>;
  /** The names of the databases that exist, in ascending order. */
  names(): Promise<string[]>;
}

const NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

/** A database name is letters, digits, ".", "_" and "-", and doesn't start with ".". It may become a file name. */
export function assertDatabaseName(name: string): void {
  if (!NAME.test(name)) throw new PortError('invalid', 'A database name is letters, digits, ".", "_" or "-", and does not start with ".".');
}
