import { PortError, type SqlDriver, type SqlExecutor } from '@starter/core';
import type { Change, SpaceStorage, SpaceTransaction } from '@starter/sync';
import { toChange } from './change-log.ts';
import { quote, type AnyTableDefinition } from './list.ts';

export interface SpaceOptions {
  /** The space this database is for. A database never changes space. */
  readonly spaceId: string;
  /** Makes this device's ID, the first time the database is opened. */
  readonly ids: { next(): string };
  /** The view table of every entity the app defines. */
  readonly tables: readonly AnyTableDefinition[];
}

const PAGE = 500;

function transactionOn(sql: SqlExecutor, tables: ReadonlyMap<string, AnyTableDefinition>): SpaceTransaction {
  const getState = async (key: string): Promise<string | null> => {
    const value = (await sql.all('select value from space_state where key = ?', [key]))[0]?.['value'];
    return typeof value === 'string' ? value : null;
  };
  return {
    getState,
    async setState(key, value) {
      await sql.run('insert into space_state (key, value) values (?, ?) on conflict (key) do update set value = excluded.value', [key, value]);
    },
    async append(changes, origin) {
      const added: Change[] = [];
      for (const change of changes) {
        const { changes: inserted } = await sql.run(
          `insert into change_log (id, device_id, timestamp, schema_version, entity, entity_id, operation, fields, origin)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict (id) do nothing`,
          [change.id, change.deviceId, change.timestamp, change.schemaVersion, change.entity, change.entityId, change.operation, JSON.stringify(change.fields), origin ?? null],
        );
        if (inserted > 0) added.push(change);
        else if (origin !== undefined) await sql.run('update change_log set origin = ? where id = ?', [origin, change.id]);
      }
      return added;
    },
    async pending(remote, after, limit) {
      const rows = await sql.all('select * from change_log where seq > ? and (origin is null or origin <> ?) order by seq limit ?', [after, remote, limit]);
      return rows.map((row) => ({ position: Number(row['seq']), change: toChange(row) }));
    },
    async *changes() {
      for (let seq = 0; ; ) {
        const rows = await sql.all('select * from change_log where seq > ? order by seq limit ?', [seq, PAGE]);
        for (const row of rows) {
          seq = Number(row['seq']);
          yield toChange(row);
        }
        if (rows.length < PAGE) return;
      }
    },
    async latestTimestamp() {
      const latest = (await sql.all('select max(timestamp) as latest from change_log'))[0]?.['latest'];
      return typeof latest === 'string' ? latest : undefined;
    },
    async history(entity, entityId) {
      return (await sql.all('select * from change_log where entity = ? and entity_id = ?', [entity, entityId])).map(toChange);
    },
    async write(entity, entityId, record) {
      const table = tables.get(entity);
      if (table === undefined) throw new PortError('invalid', `The entity "${entity}" has no view table.`);
      const key = quote(table.columns[table.key] ?? table.key);
      if (record === null) {
        await sql.run(`delete from ${quote(table.table)} where ${key} = ?`, [entityId]);
        return;
      }
      const row = Object.entries(table.toRow(record as never));
      const columns = row.map(([column]) => quote(column));
      await sql.run(
        `insert into ${quote(table.table)} (${columns.join(', ')}) values (${columns.map(() => '?').join(', ')})
         on conflict (${key}) do update set ${columns.map((column) => `${column} = excluded.${column}`).join(', ')}`,
        row.map(([, value]) => value),
      );
    },
    async clearView() {
      for (const table of tables.values()) await sql.run(`delete from ${quote(table.table)}`);
    },
  };
}

/**
 * A migrated database as the storage of one space: what the sync engine reads and writes. The
 * first time, it gives the database its space and a new device ID. After that it refuses any
 * other space, so that nothing crosses from one space to another.
 */
export async function openSpace(driver: SqlDriver, options: SpaceOptions): Promise<SpaceStorage> {
  const tables = new Map<string, AnyTableDefinition>();
  for (const table of options.tables) {
    if (tables.has(table.entity)) throw new PortError('invalid', `Two view tables are given for the entity "${table.entity}".`);
    tables.set(table.entity, table);
  }
  const deviceId = await driver.transaction(async (sql) => {
    const state = transactionOn(sql, tables);
    const space = await state.getState('space');
    if (space !== null && space !== options.spaceId) throw new PortError('invalid', 'This database belongs to another space.');
    const device = await state.getState('device');
    if (space !== null && device !== null) return device;
    const created = options.ids.next();
    await state.setState('space', options.spaceId);
    await state.setState('device', created);
    return created;
  });
  return {
    spaceId: options.spaceId,
    deviceId,
    transaction: (work) => driver.transaction((sql) => work(transactionOn(sql, tables))),
  };
}
