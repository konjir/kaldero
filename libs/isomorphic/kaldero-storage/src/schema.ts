import { definitions } from '@konjir/kaldero-core';
import { foundationMigration, type AnyTableDefinition, type Migration, type Schema } from '@konjir/storage-sqlite';
import { createSetupItemTable } from './migrations/0002-create-setup-item.ts';
import { setupItemTable } from './tables/setup-item.ts';

/**
 * Every migration of a space's database, in order. Released migrations never change: add a
 * new one instead. The `feature` and `migration` generators add to this list.
 */
export const migrations: readonly Migration[] = [
  foundationMigration,
  createSetupItemTable,
];

/** The view table of every entity. The `feature` generator adds to this list. */
export const tables: readonly AnyTableDefinition[] = [
  setupItemTable,
];

/** What the app stores. A composition root starts its device with this. */
export const schema: Schema = { definitions, migrations, tables };
