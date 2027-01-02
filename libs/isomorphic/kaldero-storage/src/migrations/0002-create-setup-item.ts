import type { Migration } from '@konjir/storage-sqlite';

/** Creates the table of setup items. Once released, a migration never changes: add another one instead. */
export const createSetupItemTable: Migration = {
  version: 2,
  name: 'create-setup-item',
  up: (tx) => tx.exec('create table "setup_item" ("id" text primary key, "kind" text not null, "name" text not null, "content" text, "off" text not null) strict'),
};
