import type { ChangeLog, SqlExecutor, SqlRow } from '@starter/core';
import type { Change } from '@starter/sync';
import type { Migration } from './migrations.ts';

/**
 * The first migration of every app: the tables the storage layer itself needs. An app's own
 * migrations follow it. `seq` is the order in which this device learned of each change, which
 * is the order the log is read in. `origin` is the remote a change is known to be on, if any.
 * `space_state` holds the space's identity on this device and the sync engine's progress.
 */
export const foundationMigration: Migration = {
  version: 1,
  name: 'foundation',
  async up(tx) {
    await tx.exec(`
      create table change_log (
        seq integer primary key autoincrement,
        id text not null unique,
        device_id text not null,
        timestamp text not null,
        schema_version integer not null,
        entity text not null,
        entity_id text not null,
        operation text not null check (operation in ('put', 'delete')),
        fields text not null,
        origin text
      ) strict;
      create index change_log_by_entity on change_log (entity, entity_id);
      create index change_log_by_timestamp on change_log (timestamp);
      create table space_state (key text primary key, value text not null) strict, without rowid;
    `);
  },
};

const PAGE = 500;

export function toChange(row: SqlRow): Change {
  return {
    id: String(row['id']),
    deviceId: String(row['device_id']),
    timestamp: String(row['timestamp']),
    schemaVersion: Number(row['schema_version']),
    entity: String(row['entity']),
    entityId: String(row['entity_id']),
    operation: row['operation'] === 'delete' ? 'delete' : 'put',
    fields: JSON.parse(String(row['fields'])) as Change['fields'],
  };
}

/**
 * The change log in SQLite. Give it a transaction handle to make an append atomic with the
 * domain write it records: `driver.transaction((tx) => { repository(tx)…; sqliteChangeLog(tx).append(…) })`.
 */
export function sqliteChangeLog(sql: SqlExecutor): ChangeLog {
  return {
    async append(changes) {
      for (const change of changes) {
        await sql.run(
          `insert into change_log (id, device_id, timestamp, schema_version, entity, entity_id, operation, fields)
           values (?, ?, ?, ?, ?, ?, ?, ?) on conflict (id) do nothing`,
          [change.id, change.deviceId, change.timestamp, change.schemaVersion, change.entity, change.entityId, change.operation, JSON.stringify(change.fields)],
        );
      }
    },
    async has(id) {
      return (await sql.all('select 1 from change_log where id = ?', [id])).length > 0;
    },
    async *read(after) {
      let seq = after === undefined ? 0 : Number(after);
      for (;;) {
        const rows = await sql.all('select * from change_log where seq > ? order by seq limit ?', [seq, PAGE]);
        for (const row of rows) {
          seq = Number(row['seq']);
          yield { change: toChange(row), cursor: String(seq) };
        }
        if (rows.length < PAGE) return;
      }
    },
  };
}
