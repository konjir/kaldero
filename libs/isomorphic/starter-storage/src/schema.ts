import { definitions } from '@starter/starter-core';
import { foundationMigration, type AnyTableDefinition, type Migration, type Schema } from '@starter/storage-sqlite';

/**
 * Every migration of a space's database, in order. Released migrations never change: add a
 * new one instead. The `feature` and `migration` generators add to this list.
 */
export const migrations: readonly Migration[] = [
  foundationMigration,
];

/** The view table of every entity. The `feature` generator adds to this list. */
export const tables: readonly AnyTableDefinition[] = [];

/** What the app stores. A composition root passes this to `openSessions`. */
export const schema: Schema = { definitions, migrations, tables };
