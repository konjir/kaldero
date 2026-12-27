import { foundationMigration } from '../change-log.ts';
import type { AnyTableDefinition } from '../list.ts';
import type { Migration } from '../migrations.ts';

/**
 * Every migration of a space's database, in order. Released migrations never change: add a
 * new one instead. The `feature` and `migration` generators add to this list.
 */
export const migrations: readonly Migration[] = [
  foundationMigration,
];

/** The view table of every entity. The `feature` generator adds to this list. */
export const tables: readonly AnyTableDefinition[] = [];
