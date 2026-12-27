import { PortError, type BlobStore, type Clock, type Databases, type Hasher, type IdGenerator, type SpaceSession, type SpaceSessions, type SqlDriver } from '@starter/core';
import { refreshView, type AnyEntityDefinition, type Space } from '@starter/sync';
import { foundationMigration } from './change-log.ts';
import { getRecord, listRecords, type AnyTableDefinition, type TableDefinition } from './list.ts';
import { migrate, type Migration } from './migrations.ts';
import { openSpace } from './space.ts';

/** What an app stores: its entities, the table of each, and every migration of a space's database, in order. */
export interface Schema {
  readonly definitions: readonly AnyEntityDefinition[];
  readonly migrations: readonly Migration[];
  readonly tables: readonly AnyTableDefinition[];
}

/** The schema of an app with no entities yet: only what every space's database has. */
export const foundationSchema: Schema = { definitions: [], migrations: [foundationMigration], tables: [] };

export interface SessionsOptions {
  /** What the app stores. Its storage library exports it. */
  readonly schema: Schema;
  readonly databases: Databases;
  /** The blob store of a space. Each space has its own. */
  blobStore(spaceId: string): BlobStore;
  readonly hasher: Hasher;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

export interface OpenSessions extends SpaceSessions {
  /** Closes every database. */
  close(): Promise<void>;
}

/** Which space this device shows is kept in a small database of its own, beside the spaces'. */
const APP = 'app';
const databaseOf = (spaceId: string): string => `space-${spaceId}`;

interface Open extends SpaceSession {
  readonly name: string;
  readonly driver: SqlDriver;
}

/**
 * Before a migration changes anything, the whole database is kept as it was, under another
 * name beside the original. One copy is enough to undo a bad migration, so older ones go.
 */
export function keepCopyIn(databases: Databases, name: string): (snapshot: Uint8Array, version: number) => Promise<void> {
  return async (snapshot, version) => {
    const copy = `${name}-before-migrating-from-v${version}`;
    await databases.delete(copy);
    await (await databases.open(copy, snapshot)).close();
    for (const other of await databases.names()) if (other.startsWith(`${name}-before-migrating-`) && other !== copy) await databases.delete(other);
  };
}

/**
 * Opens this device's storage: the current space, migrated and ready. The first time, it
 * creates one personal space. A composition root calls this with the adapters it chose.
 */
export async function openSessions(options: SessionsOptions): Promise<OpenSessions> {
  const { databases } = options;
  const { definitions, migrations, tables } = options.schema;
  const open = new Set<Open>();

  const openSpaceSession = async (spaceId: string): Promise<Open> => {
    const name = databaseOf(spaceId);
    const driver = await databases.open(name);
    try {
      const { writable } = await migrate(driver, migrations, { keepCopy: keepCopyIn(databases, name) });
      const space: Space = {
        device: await openSpace(driver, { spaceId, ids: options.ids, tables }),
        definitions,
        blobs: options.blobStore(spaceId),
        hasher: options.hasher,
        clock: options.clock,
        ids: options.ids,
      };
      // Applies what an older version of the app had to hold back.
      if (writable) await refreshView(space);
      const session: Open = {
        name,
        driver,
        space,
        writable,
        repository(definition) {
          const table = tables.find((candidate) => candidate.entity === definition.name);
          if (table === undefined) throw new PortError('invalid', `The entity "${definition.name}" has no view table.`);
          // The table was registered for this entity, so it is this entity's record type.
          const typed = table as unknown as TableDefinition<ReturnType<typeof definition.parse>>;
          return { get: (key) => getRecord(driver, typed, key), list: (query) => listRecords(driver, typed, query) };
        },
      };
      open.add(session);
      return session;
    } catch (error) {
      await driver.close();
      throw error;
    }
  };

  const app = await databases.open(APP);
  let current: Open;
  try {
    await app.exec('create table if not exists app_state (key text primary key, value text not null) strict, without rowid');
    const stored = (await app.all("select value from app_state where key = 'current_space'"))[0]?.['value'];
    const spaceId = typeof stored === 'string' ? stored : options.ids.next();
    current = await openSpaceSession(spaceId);
    if (typeof stored !== 'string') await app.run("insert into app_state (key, value) values ('current_space', ?)", [spaceId]);
  } catch (error) {
    await app.close();
    throw error;
  }

  const owned = (session: SpaceSession): Open => {
    const found = [...open].find((candidate) => candidate === session);
    if (found === undefined) throw new PortError('closed', 'That space is no longer open.');
    return found;
  };

  const discard = async (session: SpaceSession): Promise<void> => {
    const closing = owned(session);
    if (closing === current) throw new PortError('invalid', 'The current space cannot be discarded.');
    const empty = (await closing.driver.all('select 1 from change_log limit 1')).length === 0;
    open.delete(closing);
    await closing.driver.close();
    if (empty) await databases.delete(closing.name);
  };

  return {
    current: () => current,
    open: openSpaceSession,
    discard,
    async makeCurrent(session) {
      const next = owned(session);
      if (next === current) return;
      await app.run("insert into app_state (key, value) values ('current_space', ?) on conflict (key) do update set value = excluded.value", [next.space.device.spaceId]);
      const previous = current;
      current = next;
      await discard(previous);
    },
    async close() {
      for (const session of open) await session.driver.close();
      open.clear();
      await app.close();
    },
  };
}
