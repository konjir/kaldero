import { PortError, type SqlDriver, type SqlExecutor } from '@starter/core';

/** One step in the database's history. Migrations ship with the app and never change once released. */
export interface Migration {
  /** 1, 2, 3 and so on, with no gaps. It becomes SQLite's `user_version`. */
  readonly version: number;
  readonly name: string;
  up(tx: SqlExecutor): Promise<void>;
}

export interface MigrateOptions {
  /**
   * Called with a copy of the whole database before anything is changed, so that a bad
   * migration can be undone by hand. The app decides where the copy goes. It isn't called for
   * a brand-new database or one that is already up to date.
   */
  keepCopy(snapshot: Uint8Array, version: number): Promise<void>;
}

export interface MigrationResult {
  readonly from: number;
  readonly to: number;
  /** The names of the migrations that ran, in order. */
  readonly applied: readonly string[];
  /**
   * False when a newer version of the app wrote this database. It is then open for reading
   * only: SQLite itself refuses every write, and the app should ask the person to update.
   */
  readonly writable: boolean;
}

/** A migration failed. Its transaction was rolled back, so the data is as it was before it. */
export class MigrationError extends Error {
  readonly version: number;

  constructor(migration: Migration, cause: unknown) {
    super(`Migration ${migration.version} (${migration.name}) failed and was rolled back.`, { cause });
    this.name = 'MigrationError';
    this.version = migration.version;
  }
}

async function userVersion(sql: SqlExecutor): Promise<number> {
  return Number((await sql.all('pragma user_version'))[0]?.['user_version'] ?? 0);
}

/**
 * Brings the database up to the app's version. Each migration runs in one transaction together
 * with its version number, so a failure leaves both the data and the version untouched.
 */
export async function migrate(driver: SqlDriver, migrations: readonly Migration[], options: MigrateOptions): Promise<MigrationResult> {
  for (const [index, migration] of migrations.entries()) {
    if (migration.version !== index + 1) throw new PortError('invalid', `Migrations must be numbered 1, 2, 3… in order. Found ${migration.version} (${migration.name}) in position ${index + 1}.`);
  }
  const from = await userVersion(driver);
  const latest = migrations.length;
  if (from > latest) {
    await driver.exec('pragma query_only = on');
    return { from, to: from, applied: [], writable: false };
  }
  const pending = migrations.slice(from);
  if (pending.length > 0 && from > 0) await options.keepCopy(await driver.snapshot(), from);
  const applied: string[] = [];
  for (const migration of pending) {
    try {
      await driver.transaction(async (tx) => {
        await migration.up(tx);
        await tx.exec(`pragma user_version = ${migration.version}`);
      });
    } catch (error) {
      throw new MigrationError(migration, error);
    }
    applied.push(migration.name);
  }
  return { from, to: latest, applied, writable: true };
}
