import type { BlobStore, RemoteStore, SqlDriver } from '@starter/core';
import { foundationMigration, getRecord, migrate, openSpace, type AnyTableDefinition, type Migration, type TableDefinition } from '@starter/storage-sqlite';
import {
  backup,
  blobStatus,
  changeRemote,
  defineEntity,
  restoreOnLaterEdit,
  encryptionCodec,
  evictBlob,
  exportedSpace,
  exportSpace,
  fetchBlob,
  fold,
  generateEncryptionKey,
  importSpace,
  put,
  putBlob,
  rebuildView,
  refreshView,
  remoteSpaces,
  remove,
  restore,
  sync,
  SyncError,
  type AnyEntityDefinition,
  type BlobRef,
  type Change,
  type ChangeOrder,
  type Codec,
  type DeletePolicy,
  type Space,
  type SyncErrorCode,
} from '@starter/sync';
import { mergePolicyContract } from './merge-policy.ts';
import type { SqlDriverFactory } from './sql-driver.ts';
import type { Factory, TestApi } from './test-api.ts';

/** What the engine is run against: any SQL driver, blob store and remote that pass their own contracts. */
export interface SyncWorld {
  /** A new, empty database. */
  database: SqlDriverFactory;
  /** A new, empty blob store. */
  blobStore: Factory<BlobStore>;
  /** A new, empty remote. */
  remoteStore: Factory<RemoteStore>;
}

// ---- A made-up entity. The engine has never heard of it. -----------------------------------------

interface Item {
  readonly id: string;
  readonly title: string;
  readonly note: string | null;
  readonly tags: readonly string[];
  readonly count: number;
  readonly file: BlobRef | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const textOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string';

function parseCommon(input: unknown): Omit<Item, 'note'> {
  if (!isRecord(input)) throw new Error('Not an item.');
  const { id, title, tags = [], count = 0, file = null } = input;
  if (typeof id !== 'string' || typeof title !== 'string' || !Array.isArray(tags) || typeof count !== 'number' || !(file === null || isRecord(file))) throw new Error('Not an item.');
  return { id, title, tags: tags as string[], count, file: file as BlobRef | null };
}

function parseItem(input: unknown): Item {
  const note = (input as { note?: unknown }).note ?? null;
  if (!textOrNull(note)) throw new Error('Not an item.');
  return { ...parseCommon(input), note };
}

const item = defineEntity({
  name: 'item',
  schemaVersion: 1,
  keyOf: (record: Item) => record.id,
  parse: parseItem,
  upcasters: {},
  blobsOf: (record) => (record.file === null ? [] : [record.file]),
});

/** The same entity with merge policies of its own: tags are united, and the count only goes up. */
const mergingItem = defineEntity({
  ...item,
  merge: {
    tags: (current, incoming) => [...new Set([...(current ?? []), ...incoming])].toSorted(),
    count: (current, incoming) => Math.max(current ?? 0, incoming),
  },
});

const itemTable: TableDefinition<Item> = {
  entity: 'item',
  table: 'item',
  key: 'id',
  columns: { id: 'id', title: 'title', note: 'note', tags: 'tags', count: 'count', file: 'file' },
  toRow: (record) => ({ id: record.id, title: record.title, note: record.note, tags: JSON.stringify(record.tags), count: record.count, file: record.file === null ? null : JSON.stringify(record.file) }),
  fromRow: (row) => ({
    id: String(row['id']),
    title: String(row['title']),
    note: row['note'] === null ? null : String(row['note']),
    tags: JSON.parse(String(row['tags'])) as string[],
    count: Number(row['count']),
    file: row['file'] === null ? null : (JSON.parse(String(row['file'])) as BlobRef),
  }),
};

const createItems: Migration = {
  version: 2,
  name: 'items',
  up: (tx) => tx.exec('create table item (id text primary key, title text not null, note text, tags text not null, count integer not null, file text) strict'),
};

// The next version of the app renames "note" to "memo".
interface Item2 extends Omit<Item, 'note'> {
  readonly memo: string | null;
}

const item2 = defineEntity({
  name: 'item',
  schemaVersion: 2,
  keyOf: (record: Item2) => record.id,
  parse(input): Item2 {
    const memo = (input as { memo?: unknown }).memo ?? null;
    if (!textOrNull(memo)) throw new Error('Not an item.');
    return { ...parseCommon(input), memo };
  },
  upcasters: { 1: ({ note, ...rest }) => (note === undefined ? rest : { ...rest, memo: note }) },
});

const itemTable2: TableDefinition<Item2> = {
  entity: 'item',
  table: 'item',
  key: 'id',
  columns: { id: 'id', title: 'title', memo: 'memo', tags: 'tags', count: 'count', file: 'file' },
  toRow: (record) => ({ id: record.id, title: record.title, memo: record.memo, tags: JSON.stringify(record.tags), count: record.count, file: record.file === null ? null : JSON.stringify(record.file) }),
  fromRow: (row) => ({
    id: String(row['id']),
    title: String(row['title']),
    memo: row['memo'] === null ? null : String(row['memo']),
    tags: JSON.parse(String(row['tags'])) as string[],
    count: Number(row['count']),
    file: row['file'] === null ? null : (JSON.parse(String(row['file'])) as BlobRef),
  }),
};

const renameNote: Migration = { version: 3, name: 'rename-note', up: (tx) => tx.exec('alter table item rename column note to memo') };

interface Schema {
  readonly definition: AnyEntityDefinition;
  readonly table: AnyTableDefinition;
  readonly migrations: readonly Migration[];
}

const version1: Schema = { definition: item, table: itemTable, migrations: [foundationMigration, createItems] };
const version1Merging: Schema = { ...version1, definition: mergingItem };
const version2: Schema = { definition: item2, table: itemTable2, migrations: [foundationMigration, createItems, renameNote] };

// ---- Simulated devices --------------------------------------------------------------------------

/** Counts the steps a sync takes, and fails at a chosen one, as a crash or a lost connection would. */
interface Faults {
  armed: boolean;
  at: number;
  seen: number;
}

const CRASH = 'simulated crash';

function step(faults: Faults | undefined): void {
  if (faults === undefined || !faults.armed) return;
  faults.seen += 1;
  if (faults.seen === faults.at) throw new Error(CRASH);
}

/** A remote that can fail before a call, or after the call has taken effect but before its answer arrives. */
function unreliableRemote(remote: RemoteStore, faults: Faults, created: string[] = []): RemoteStore {
  const around = async <T>(call: () => Promise<T>): Promise<T> => {
    step(faults);
    const result = await call();
    step(faults);
    return result;
  };
  return {
    async *list(prefix, after) {
      step(faults);
      yield* remote.list(prefix, after);
    },
    get: (path) => around(() => remote.get(path)),
    createIfAbsent: (path, bytes) =>
      around(async () => {
        const result = await remote.createIfAbsent(path, bytes);
        if (result === 'created') created.push(path);
        return result;
      }),
    delete: (path) => remote.delete(path),
  };
}

/** A database that can fail before a transaction starts, or at its end, which rolls it back. */
function unreliableDriver(driver: SqlDriver, faults: Faults): SqlDriver {
  return {
    ...driver,
    transaction(work) {
      step(faults);
      return driver.transaction(async (tx) => {
        const result = await work(tx);
        step(faults);
        return result;
      });
    },
  };
}

function unreliableBlobs(store: BlobStore, faults: Faults): BlobStore {
  return {
    ...store,
    async putIfAbsent(hash, bytes) {
      step(faults);
      const result = await store.putIfAbsent(hash, bytes);
      step(faults);
      return result;
    },
  };
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

interface Setup {
  readonly space?: string;
  readonly schema?: Schema;
  readonly order?: ChangeOrder | undefined;
  readonly deletes?: DeletePolicy | undefined;
  readonly codec?: Codec | undefined;
  readonly wantsBlob?: ((blob: BlobRef) => boolean) | undefined;
  /** What this device's clock says when the test starts. Clocks need not agree. */
  readonly time?: number;
  /** Reopen this database, as the same device, instead of making a new one. */
  readonly reopen?: Device;
  readonly faults?: Faults;
}

interface Device {
  readonly name: string;
  readonly driver: SqlDriver;
  readonly blobs: BlobStore;
  readonly space: Space;
  readonly clock: { time: number };
  /** The view table, in key order. */
  view(): Promise<unknown[]>;
  /** The IDs of every change in the log. */
  log(): Promise<string[]>;
}

const NOON = Date.UTC(2026, 0, 1, 12);
const HOUR = 3_600_000;

/** Everything one test makes, so that it can all be closed afterwards. */
interface Lab {
  device(name: string, setup?: Setup): Promise<Device>;
  remote(): Promise<RemoteStore>;
}

function inLab(world: SyncWorld, test: (lab: Lab) => Promise<void>): () => Promise<void> {
  return async () => {
    const drivers: SqlDriver[] = [];
    const lab: Lab = {
      remote: async () => world.remoteStore(),
      async device(name, setup = {}) {
        const schema = setup.schema ?? version1;
        let driver = setup.reopen?.driver;
        if (driver === undefined) {
          driver = await world.database();
          drivers.push(driver);
        }
        await migrate(driver, schema.migrations, { keepCopy: () => Promise.resolve() });
        let issued = 0;
        const ids = {
          next() {
            issued += 1;
            return `${name}-${setup.reopen === undefined ? '' : 'again-'}${String(issued).padStart(6, '0')}`;
          },
        };
        const local = setup.faults === undefined ? driver : unreliableDriver(driver, setup.faults);
        const stored = setup.reopen?.blobs ?? (await world.blobStore());
        const blobs = setup.faults === undefined ? stored : unreliableBlobs(stored, setup.faults);
        const clock = setup.reopen?.clock ?? { time: setup.time ?? NOON };
        const space: Space = {
          device: await openSpace(local, { spaceId: setup.space ?? 'home', ids, tables: [schema.table] }),
          definitions: [schema.definition],
          blobs,
          hasher: { sha256 },
          clock: { now: () => clock.time },
          ids,
          order: setup.order,
          deletes: setup.deletes,
          codec: setup.codec,
          wantsBlob: setup.wantsBlob,
        };
        const reader = driver;
        return {
          name,
          driver,
          blobs: stored,
          space,
          clock,
          view: () => reader.all('select * from item order by id'),
          log: async () => (await reader.all('select id from change_log order by id')).map((row) => String(row['id'])),
        };
      },
    };
    try {
      await test(lab);
    } finally {
      for (const driver of drivers) await driver.close();
    }
  };
}

const blank = (id: string, title: string): Item => ({ id, title, note: null, tags: [], count: 0, file: null });

/** Saves an item a moment later than the device's last write, as a person would. */
async function save(device: Device, record: Item): Promise<void> {
  device.clock.time += 1000;
  await put(device.space, item, record);
}

async function edit(device: Device, id: string, changes: Partial<Item>): Promise<void> {
  const current = await getRecord(device.driver, itemTable, id);
  if (current !== null) await save(device, { ...current, ...changes });
}

/** For a save that may be of a record deleted for good. Any other failure is still a failure. */
function unlessDeleted(error: unknown): void {
  if (!(error instanceof SyncError) || error.code !== 'deleted') throw error;
}

async function discard(device: Device, id: string): Promise<void> {
  device.clock.time += 1000;
  await remove(device.space, item, id);
}

/** Syncs every device with the remote until none has anything left to send or receive. */
async function settle(devices: readonly Device[], remote: RemoteStore): Promise<void> {
  for (let round = 0; round < 2; round += 1) for (const device of devices) await sync(device.space, remote);
}

async function failure(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  return undefined;
}

async function expectSyncError(expect: TestApi['expect'], action: () => Promise<unknown>, code: SyncErrorCode): Promise<void> {
  const thrown = await failure(action);
  expect(thrown instanceof SyncError).toBe(true);
  expect((thrown as SyncError).code).toBe(code);
}

async function paths(remote: RemoteStore, prefix = ''): Promise<string[]> {
  const all: string[] = [];
  for await (const { key } of remote.list(prefix)) all.push(key);
  return all;
}

// ---- Random histories ---------------------------------------------------------------------------

function randomness(seed: number): { chance(probability: number): boolean; below(limit: number): number; pick<V>(options: readonly V[]): V } {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
  return { chance: (probability) => next() < probability, below: (limit) => Math.floor(next() * limit), pick: (options) => options[Math.floor(next() * options.length)]! };
}

interface Variation {
  readonly schema?: Schema;
  readonly order?: ChangeOrder;
  readonly deletes?: DeletePolicy;
  readonly encrypted?: boolean;
  readonly wantsBlob?: (blob: BlobRef) => boolean;
}

const compareText = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0);

/** Another total order: by device first. Any order works, as long as every device uses the same one. */
const deviceFirst: ChangeOrder = {
  name: 'device-first',
  compare: (left, right) => compareText(left.deviceId, right.deviceId) || compareText(left.timestamp, right.timestamp) || compareText(left.id, right.id),
};

const IDS = ['a', 'b', 'c', 'd', 'e'];
const TAGS = ['red', 'green', 'blue', 'old', 'new'];

/**
 * Three devices whose clocks disagree by days make random edits to the same few records and
 * sync at random moments, while a device in another space uses the same remote. Then every
 * device syncs, and they must all agree.
 */
async function simulate(lab: Lab, expect: TestApi['expect'], seed: number, variation: Variation): Promise<void> {
  const random = randomness(seed);
  const remote = await lab.remote();
  const codec = variation.encrypted === true ? encryptionCodec(await generateEncryptionKey()) : undefined;
  const setup: Setup = { schema: variation.schema ?? version1, order: variation.order, deletes: variation.deletes, codec, wantsBlob: variation.wantsBlob };
  const devices = [await lab.device('phone', setup), await lab.device('laptop', { ...setup, time: NOON + 72 * HOUR }), await lab.device('tablet', { ...setup, time: NOON - 5 * HOUR })];
  const stranger = await lab.device('stranger', { ...setup, space: 'elsewhere' });

  for (let turn = 0; turn < 70; turn += 1) {
    const device = random.pick(devices);
    const id = random.pick(IDS);
    // Sometimes no time passes at all, so that timestamps tie and the tie-breaks decide.
    if (random.chance(0.8)) device.clock.time += random.below(5000);
    const action = random.below(10);
    // Where deletes are final, making a record that this device knows to be deleted is refused. That is one of the things that happen.
    if (action < 3) await put(device.space, item, { ...blank(id, `${device.name} made ${id} at turn ${turn}`), tags: [random.pick(TAGS)], count: random.below(5) }).catch(unlessDeleted);
    else if (action < 5) await edit(device, id, { title: `${device.name} renamed ${id} at turn ${turn}` });
    else if (action < 6) await edit(device, id, { tags: [random.pick(TAGS), random.pick(TAGS)], count: random.below(9), note: random.chance(0.5) ? null : `note ${turn}` });
    else if (action < 7) await edit(device, id, { file: await putBlob(device.space, Uint8Array.of(turn, seed % 251, random.below(256)), 'application/octet-stream') });
    else if (action < 8) await remove(device.space, item, id);
    else {
      await sync(device.space, remote);
      // Delivered twice.
      if (random.chance(0.3)) await sync(device.space, remote);
    }
    if (turn % 20 === 0) {
      await put(stranger.space, item, blank(random.pick(IDS), 'from another space'));
      await sync(stranger.space, remote);
    }
  }
  await settle([...devices, stranger], remote);

  const [first, ...others] = devices;
  const expected = await first!.view();
  const changes = await first!.log();
  for (const other of others) {
    expect(await other.view()).toEqual(expected);
    expect(await other.log()).toEqual(changes);
  }
  // The log is the source of truth: a view rebuilt from it is the view that was built change by change.
  for (const device of devices) {
    await rebuildView(device.space);
    expect(await device.view()).toEqual(expected);
  }
  // Scope: nothing crossed between the two spaces, though they share a remote.
  expect(JSON.stringify(expected).includes('from another space')).toBe(false);
  expect((await stranger.view()).every((row) => (row as { title: string }).title === 'from another space')).toBe(true);
  expect((await remoteSpaces(remote)).toSorted()).toEqual(['elsewhere', 'home']);

  // Random delivery order and duplicates: a device handed the same changes shuffled, in uneven
  // pieces, some of them twice, builds the same view.
  const all: Change[] = [];
  await first!.space.device.transaction(async (tx) => {
    for await (const change of tx.changes()) all.push(change);
  });
  const shuffled = [...all, ...all.filter(() => random.chance(0.3))];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = random.below(index + 1);
    [shuffled[index], shuffled[swap]] = [shuffled[swap]!, shuffled[index]!];
  }
  const late = await lab.device('late', setup);
  while (shuffled.length > 0) {
    const piece = shuffled.splice(0, 1 + random.below(7));
    await late.space.device.transaction(async (tx) => {
      await fold({ changes: await tx.append(piece), definitions: late.space.definitions, target: tx, order: setup.order, deletes: setup.deletes });
    });
  }
  expect(await late.view()).toEqual(expected);

  // Partial sync: with "all blobs", every blob a record refers to is on every device.
  if (variation.wantsBlob !== undefined) {
    for (const device of devices) {
      for (const row of expected) {
        const file = (row as { file: string | null }).file;
        if (file !== null) expect(await blobStatus(device.space, (JSON.parse(file) as BlobRef).hash)).toBe('available');
      }
    }
  }
}

/**
 * A record that one device edits while offline, not knowing that the other deletes it. The
 * edit is made either an hour before the delete or an hour after it, and arrives after it.
 */
async function editedOfflineAndDeleted(lab: Lab, deletes: DeletePolicy | undefined, edited: 'before the delete' | 'after the delete'): Promise<{ phone: Device; laptop: Device }> {
  const remote = await lab.remote();
  const phone = await lab.device('phone', { deletes });
  const laptop = await lab.device('laptop', { deletes });
  await save(phone, blank('a', 'original'));
  await settle([phone, laptop], remote);

  if (edited === 'after the delete') laptop.clock.time += HOUR;
  else phone.clock.time += HOUR;
  await edit(laptop, 'a', { title: 'edited offline' });
  await discard(phone, 'a');
  await sync(phone.space, remote);
  await settle([laptop, phone], remote);
  return { phone, laptop };
}

// ---- The suite ----------------------------------------------------------------------------------

/**
 * The sync engine, run against real adapters: several devices, one remote, and everything that
 * goes wrong between them. Whatever happens, the devices must end up the same.
 */
export function syncContract(world: SyncWorld, { describe, it, expect }: TestApi): void {
  const scenario = (name: string, test: (lab: Lab) => Promise<void>): void => it(name, inLab(world, test));

  describe('Sync contract: devices agree', () => {
    scenario('two devices exchange their records through a remote', async (lab) => {
      const remote = await lab.remote();
      const phone = await lab.device('phone');
      const laptop = await lab.device('laptop');
      await save(phone, blank('a', 'from the phone'));
      await save(laptop, blank('b', 'from the laptop'));

      const first = await sync(phone.space, remote);
      expect(first.changes).toEqual({ uploaded: 1, downloaded: 0 });
      const second = await sync(laptop.space, remote);
      expect(second.changes).toEqual({ uploaded: 1, downloaded: 1 });
      await sync(phone.space, remote);

      expect((await phone.view()).length).toBe(2);
      expect(await laptop.view()).toEqual(await phone.view());
      expect(phone.space.device.deviceId === laptop.space.device.deviceId).toBe(false);
    });

    scenario('edits to different fields of one record both survive, and the later edit to the same field wins', async (lab) => {
      const remote = await lab.remote();
      const phone = await lab.device('phone');
      const laptop = await lab.device('laptop');
      await save(phone, blank('a', 'first title'));
      await settle([phone, laptop], remote);

      await edit(phone, 'a', { title: 'the phone’s title' });
      laptop.clock.time += 60_000;
      await edit(laptop, 'a', { note: 'the laptop’s note', title: 'the laptop’s title' });
      await settle([phone, laptop], remote);

      expect(await getRecord(phone.driver, itemTable, 'a')).toEqual({ ...blank('a', 'the laptop’s title'), note: 'the laptop’s note' });
      expect(await laptop.view()).toEqual(await phone.view());
    });

    scenario('each field merges by its own policy, and fields without one take the latest value', async (lab) => {
      const remote = await lab.remote();
      const phone = await lab.device('phone', { schema: version1Merging });
      const laptop = await lab.device('laptop', { schema: version1Merging });
      await save(phone, { ...blank('a', 'shared'), tags: ['red'], count: 2 });
      await settle([phone, laptop], remote);

      await edit(phone, 'a', { tags: ['green'], count: 7, title: 'the phone’s title' });
      laptop.clock.time += 60_000;
      await edit(laptop, 'a', { tags: ['blue'], count: 4, title: 'the laptop’s title' });
      await settle([phone, laptop], remote);

      // Tags are united and the count only goes up, though the laptop's edit is the later one.
      expect(await getRecord(phone.driver, itemTable, 'a')).toEqual({ ...blank('a', 'the laptop’s title'), tags: ['blue', 'green', 'red'], count: 7 });
      expect(await laptop.view()).toEqual(await phone.view());
      await rebuildView(laptop.space);
      expect(await laptop.view()).toEqual(await phone.view());
    });

    scenario('syncing again with nothing new changes nothing', async (lab) => {
      const remote = await lab.remote();
      const phone = await lab.device('phone');
      const laptop = await lab.device('laptop');
      await save(phone, blank('a', 'once'));
      await settle([phone, laptop], remote);
      const files = await paths(remote);
      const view = await laptop.view();

      for (const device of [phone, laptop]) {
        const again = await sync(device.space, remote);
        expect(again.changes).toEqual({ uploaded: 0, downloaded: 0 });
        expect(again.complete).toBe(true);
      }
      expect(await paths(remote)).toEqual(files);
      expect(await laptop.view()).toEqual(view);
    });

    scenario('each device writes only its own files, and a change is never uploaded back to where it came from', async (lab) => {
      const remote = await lab.remote();
      const phone = await lab.device('phone');
      const laptop = await lab.device('laptop');
      await save(phone, blank('a', 'from the phone'));
      await save(laptop, blank('b', 'from the laptop'));
      await settle([phone, laptop], remote);
      await settle([phone, laptop], remote);

      const batches = await paths(remote, 'home/changes/');
      expect(batches.length).toBe(2);
      for (const path of batches) {
        const batch = JSON.parse(new TextDecoder().decode((await remote.get(path)) ?? new Uint8Array())) as { device: string; changes: Change[] };
        expect(path.startsWith(`home/changes/${batch.device}/`)).toBe(true);
        expect(batch.changes.every((change) => change.deviceId === batch.device)).toBe(true);
      }
    });

    scenario('a clock that is behind does not make a device lose to changes it has already seen', async (lab) => {
      const remote = await lab.remote();
      const ahead = await lab.device('ahead', { time: NOON + 30 * 24 * HOUR });
      const behind = await lab.device('behind', { time: NOON - 30 * 24 * HOUR });
      await save(ahead, blank('a', 'written by the clock that is a month ahead'));
      await settle([ahead, behind], remote);

      await edit(behind, 'a', { title: 'written afterwards, by the clock that is a month behind' });
      await settle([ahead, behind], remote);

      expect((await getRecord(ahead.driver, itemTable, 'a'))?.title).toBe('written afterwards, by the clock that is a month behind');
      expect(await behind.view()).toEqual(await ahead.view());
    });

    for (const [name, variation] of [
      ['with every default', {}],
      ['with merge policies, restoring deletes, encryption, all blobs and another order', { schema: version1Merging, deletes: restoreOnLaterEdit, encrypted: true, wantsBlob: () => true, order: deviceFirst }],
      ['with merge policies and encryption', { schema: version1Merging, encrypted: true }],
      ['with another order, restoring deletes and all blobs', { order: deviceFirst, deletes: restoreOnLaterEdit, wantsBlob: () => true }],
      ['with merge policies, another order and all blobs', { schema: version1Merging, order: deviceFirst, wantsBlob: () => true }],
      ['with restoring deletes and encryption', { deletes: restoreOnLaterEdit, encrypted: true }],
    ] as const satisfies readonly (readonly [string, Variation])[]) {
      for (const seed of [1, 2, 3]) scenario(`random histories end the same on every device, ${name} (seed ${seed})`, (lab) => simulate(lab, expect, seed, variation));
    }
  });

  mergePolicyContract(
    mergingItem,
    [blank('record', 'first'), { tags: ['red'], count: 3 }, { tags: ['green', 'red'], count: 1 }, { title: 'second', count: 9 }, { tags: [], note: 'noted' }, { tags: ['blue'], count: 4 }, { title: 'third' }],
    { describe, it, expect },
  );

  describe('Sync contract: failures', () => {
    scenario('a crash at any step of a sync loses nothing, and the next sync finishes the work', async (lab) => {
      const faults: Faults = { armed: false, at: 0, seen: 0 };
      const created: string[] = [];
      const reliable = await lab.remote();
      const remote = unreliableRemote(reliable, faults, created);
      const phone = await lab.device('phone');
      const laptop = await lab.device('laptop', { faults });
      let crashes = 0;

      // Each round both devices have new work, so every sync has something to send and to receive.
      // The crash moves one step later each round, until a sync gets through without reaching it.
      for (let at = 1; ; at += 1) {
        await save(phone, { ...blank(`p${at}`, 'from the phone'), file: await putBlob(phone.space, Uint8Array.of(1, at % 256, at >> 8), 'text/plain') });
        await sync(phone.space, reliable);
        await save(laptop, { ...blank(`l${at}`, 'from the laptop'), file: await putBlob(laptop.space, Uint8Array.of(2, at % 256, at >> 8), 'text/plain') });
        const before = await laptop.log();

        Object.assign(faults, { armed: true, at, seen: 0 });
        const thrown = await failure(() => sync(laptop.space, remote));
        faults.armed = false;
        if (thrown !== undefined) {
          expect((thrown as Error).message).toBe(CRASH);
          crashes += 1;
        }

        // No local data is lost, whatever was interrupted.
        const after = new Set(await laptop.log());
        expect(before.every((id) => after.has(id))).toBe(true);
        expect((await getRecord(laptop.driver, itemTable, `l${at}`))?.title).toBe('from the laptop');

        await settle([laptop, phone], reliable);
        expect(await laptop.view()).toEqual(await phone.view());
        expect((await phone.view()).length).toBe(at * 2);
        if (thrown === undefined) break;
      }
      expect(crashes > 20).toBe(true);
      // Immutable files: nothing was ever written twice.
      expect(new Set(created).size).toBe(created.length);

      await rebuildView(laptop.space);
      expect(await laptop.view()).toEqual(await phone.view());
    });

    scenario('a sync that is cancelled stops cleanly and can be run again', async (lab) => {
      const remote = await lab.remote();
      const phone = await lab.device('phone');
      const laptop = await lab.device('laptop');
      await save(phone, blank('a', 'to be sent'));
      const cancelled = new AbortController();
      cancelled.abort();

      const stopped = await sync(phone.space, remote, { signal: cancelled.signal });
      expect(stopped.complete).toBe(false);
      expect(stopped.changes.uploaded).toBe(0);
      expect((await phone.view()).length).toBe(1);

      await settle([phone, laptop], remote);
      expect(await laptop.view()).toEqual(await phone.view());
    });

    scenario('a damaged file on the remote is reported and skipped, and taken once it is whole', async (lab) => {
      const remote = await lab.remote();
      const phone = await lab.device('phone');
      const laptop = await lab.device('laptop');
      await save(phone, blank('a', 'whole'));
      await sync(phone.space, remote);
      const device = phone.space.device.deviceId;
      await remote.createIfAbsent(`home/changes/${device}/000000000099-000000000099.json`, new TextEncoder().encode('{"format":1,"space":"home","changes":[{"id":'));

      const result = await sync(laptop.space, remote);
      expect(result.rejectedFiles).toEqual([`${device}/000000000099-000000000099.json`]);
      expect(result.changes.downloaded).toBe(1);
      expect(await laptop.view()).toEqual(await phone.view());
      // It is tried again each time, not forgotten.
      expect((await sync(laptop.space, remote)).rejectedFiles.length).toBe(1);
    });
  });

  describe('Sync contract: deletes', () => {
    scenario('an edit made before a delete never brings the record back, however late it arrives', async (lab) => {
      const { phone, laptop } = await editedOfflineAndDeleted(lab, undefined, 'before the delete');
      expect(await phone.view()).toEqual([]);
      expect(await laptop.view()).toEqual([]);
    });

    scenario('with restoring deletes, an edit made after a delete restores the record, with the fields it had', async (lab) => {
      const { phone, laptop } = await editedOfflineAndDeleted(lab, restoreOnLaterEdit, 'after the delete');
      expect(await getRecord(phone.driver, itemTable, 'a')).toEqual(blank('a', 'edited offline'));
      expect(await laptop.view()).toEqual(await phone.view());
    });

    scenario('by default deletes are final: no edit restores the record, and saving it again is refused', async (lab) => {
      const { phone, laptop } = await editedOfflineAndDeleted(lab, undefined, 'after the delete');
      expect(await phone.view()).toEqual([]);
      expect(await laptop.view()).toEqual([]);
      const logged = await laptop.space.device.transaction(async (tx) => (await tx.history('item', 'a')).length);
      await expectSyncError(expect, () => save(laptop, blank('a', 'made again')), 'deleted');
      expect(await laptop.view()).toEqual([]);
      // Nothing was logged for the save that was refused.
      expect(await laptop.space.device.transaction(async (tx) => (await tx.history('item', 'a')).length)).toBe(logged);
    });

    scenario('a tombstone outlives a rebuild, and a new device learns of the delete', async (lab) => {
      const remote = await lab.remote();
      const phone = await lab.device('phone');
      await save(phone, blank('a', 'short-lived'));
      await discard(phone, 'a');
      await save(phone, blank('b', 'kept'));
      await sync(phone.space, remote);
      await rebuildView(phone.space);

      const tablet = await lab.device('tablet');
      await sync(tablet.space, remote);
      expect((await tablet.view()).length).toBe(1);
      expect(await tablet.view()).toEqual(await phone.view());
      expect((await tablet.log()).length).toBe(3);
    });
  });

  describe('Sync contract: schema versions', () => {
    scenario('an older app keeps changes it cannot read, and applies them once it is updated', async (lab) => {
      const remote = await lab.remote();
      const updated = await lab.device('updated', { schema: version2 });
      const old = await lab.device('old', { schema: version1 });

      await save(old, { ...blank('a', 'written by the old app'), note: 'an old note' });
      await sync(old.space, remote);
      await sync(updated.space, remote);
      // The new app reads the old app's change through the upcaster.
      expect(await getRecord(updated.driver, itemTable2, 'a')).toEqual({ id: 'a', title: 'written by the old app', memo: 'an old note', tags: [], count: 0, file: null });

      updated.clock.time += 5000;
      await put(updated.space, item2, { id: 'a', title: 'retitled by the new app', memo: 'an old note', tags: [], count: 0, file: null });
      await put(updated.space, item2, { id: 'b', title: 'written by the new app', memo: 'a new memo', tags: [], count: 0, file: null });
      await sync(updated.space, remote);

      const held = await sync(old.space, remote);
      expect(held.changes.downloaded).toBe(2);
      expect(held.held > 0).toBe(true);
      // The old app shows what it can read, and the changes it can't are in its log, not dropped.
      expect(await getRecord(old.driver, itemTable, 'a')).toEqual({ ...blank('a', 'written by the old app'), note: 'an old note' });
      expect(await getRecord(old.driver, itemTable, 'b')).toBe(null);
      expect(await old.log()).toEqual(await updated.log());

      // The app is updated on the old device: same database, new migration, new definition.
      const now = await lab.device('old', { schema: version2, reopen: old });
      expect(now.space.device.deviceId).toBe(old.space.device.deviceId);
      expect((await refreshView(now.space)) === undefined).toBe(false);
      expect(await now.view()).toEqual(await updated.view());
      expect((await getRecord(now.driver, itemTable2, 'a'))?.title).toBe('retitled by the new app');
      expect((await refreshView(now.space)) === undefined).toBe(true);
    });

    scenario('a schema version without its upcaster is refused before anything is folded', async (lab) => {
      const broken = { ...version2, definition: { ...item2, upcasters: {} } };
      const device = await lab.device('phone', { schema: broken });
      const thrown = await failure(() => rebuildView(device.space));
      expect(String((thrown as Error | undefined)?.message).includes('no upcaster from version 1')).toBe(true);
    });
  });

  describe('Sync contract: blobs', () => {
    scenario('a blob reaches the remote before the change that refers to it', async (lab) => {
      const created: string[] = [];
      const remote = unreliableRemote(await lab.remote(), { armed: false, at: 0, seen: 0 }, created);
      const phone = await lab.device('phone');
      const file = await putBlob(phone.space, Uint8Array.of(1, 2, 3), 'image/png');
      await save(phone, { ...blank('a', 'with a picture'), file });

      const result = await sync(phone.space, remote);
      expect(result.blobs.uploaded).toBe(1);
      const blobAt = created.findIndex((path) => path.endsWith(file.hash));
      const changeAt = created.findIndex((path) => path.startsWith('home/changes/'));
      expect(blobAt >= 0 && changeAt > blobAt).toBe(true);
      expect(file).toEqual({ hash: await sha256(Uint8Array.of(1, 2, 3)), mediaType: 'image/png', size: 3 });
    });

    scenario('blobs come on demand, are checked against their hash, and are only evicted once safely on the remote', async (lab) => {
      const remote = await lab.remote();
      const phone = await lab.device('phone');
      const laptop = await lab.device('laptop');
      const file = await putBlob(phone.space, Uint8Array.of(9, 8, 7), 'image/png');
      await save(phone, { ...blank('a', 'with a picture'), file });

      // Not on the remote yet, so it must not be evicted.
      expect(await evictBlob(phone.space, remote, file.hash).catch(() => 'kept')).toBe('kept');
      expect(await blobStatus(phone.space, file.hash)).toBe('available');

      await settle([phone, laptop], remote);
      expect((await getRecord(laptop.driver, itemTable, 'a'))?.file).toEqual(file);
      expect(await blobStatus(laptop.space, file.hash)).toBe('not downloaded');

      expect(await fetchBlob(laptop.space, remote, file.hash)).toBe(true);
      expect(await blobStatus(laptop.space, file.hash)).toBe('available');
      expect(Array.from((await laptop.blobs.get(file.hash)) ?? [])).toEqual([9, 8, 7]);

      expect(await evictBlob(phone.space, remote, file.hash)).toBe('evicted');
      expect(await blobStatus(phone.space, file.hash)).toBe('not downloaded');
      expect(await fetchBlob(phone.space, remote, file.hash)).toBe(true);
    });

    scenario('a blob whose content does not match its hash is refused', async (lab) => {
      const remote = await lab.remote();
      const phone = await lab.device('phone');
      const laptop = await lab.device('laptop', { wantsBlob: () => true });
      const hash = await sha256(Uint8Array.of(1, 2, 3));
      await remote.createIfAbsent(`home/blobs/${hash.slice(0, 2)}/${hash}`, Uint8Array.of(6, 6, 6));
      await save(phone, { ...blank('a', 'refers to a blob that is wrong on the remote'), file: { hash, mediaType: 'image/png', size: 3 } });
      await sync(phone.space, remote);

      const result = await sync(laptop.space, remote);
      expect(result.rejectedBlobs).toEqual([hash]);
      expect(await blobStatus(laptop.space, hash)).toBe('not downloaded');
      expect(await evictBlob(laptop.space, remote, hash)).toBe('kept');
    });

    scenario('the app chooses which blobs to download with the changes', async (lab) => {
      const remote = await lab.remote();
      const phone = await lab.device('phone');
      const laptop = await lab.device('laptop', { wantsBlob: (blob) => blob.mediaType === 'image/png' && blob.size < 4 });
      const small = await putBlob(phone.space, Uint8Array.of(1), 'image/png');
      const large = await putBlob(phone.space, Uint8Array.of(1, 2, 3, 4, 5), 'image/png');
      const other = await putBlob(phone.space, Uint8Array.of(2), 'video/mp4');
      await save(phone, { ...blank('a', 'small picture'), file: small });
      await save(phone, { ...blank('b', 'large picture'), file: large });
      await save(phone, { ...blank('c', 'video'), file: other });
      await sync(phone.space, remote);

      expect((await sync(laptop.space, remote)).blobs.downloaded).toBe(1);
      expect(await blobStatus(laptop.space, small.hash)).toBe('available');
      expect(await blobStatus(laptop.space, large.hash)).toBe('not downloaded');
      expect(await blobStatus(laptop.space, other.hash)).toBe('not downloaded');
    });
  });

  describe('Sync contract: what devices must agree on', () => {
    scenario('devices that order changes differently refuse to sync', async (lab) => {
      const remote = await lab.remote();
      const phone = await lab.device('phone');
      const laptop = await lab.device('laptop', { order: deviceFirst });
      await save(phone, blank('a', 'ordered by clock'));
      await save(laptop, blank('b', 'ordered by device'));
      await sync(phone.space, remote);

      await expectSyncError(expect, () => sync(laptop.space, remote), 'order-mismatch');
      expect((await laptop.view()).length).toBe(1);
      expect((await paths(remote, 'home/changes/')).length).toBe(1);

      // Nor may one device change its order once it has data in that order.
      const changed = await lab.device('phone', { order: deviceFirst, reopen: phone });
      const another = await lab.remote();
      await expectSyncError(expect, () => sync(changed.space, another), 'order-mismatch');
    });

    scenario('encrypted files are unreadable on the remote, and to a device with the wrong key or none', async (lab) => {
      const remote = await lab.remote();
      const codec = encryptionCodec(await generateEncryptionKey());
      const phone = await lab.device('phone', { codec });
      const laptop = await lab.device('laptop', { codec });
      const file = await putBlob(phone.space, new TextEncoder().encode('a secret picture'), 'image/png');
      await save(phone, { ...blank('a', 'a secret title'), file });
      await settle([phone, laptop], remote);

      expect(await laptop.view()).toEqual(await phone.view());
      expect(await fetchBlob(laptop.space, remote, file.hash)).toBe(true);
      expect(new TextDecoder().decode((await laptop.blobs.get(file.hash)) ?? new Uint8Array())).toBe('a secret picture');
      for (const path of [...(await paths(remote, 'home/changes/')), ...(await paths(remote, 'home/blobs/'))]) {
        expect(new TextDecoder().decode((await remote.get(path)) ?? new Uint8Array()).includes('secret')).toBe(false);
      }

      const wrongKey = await lab.device('wrong', { codec: encryptionCodec(await generateEncryptionKey()) });
      await expectSyncError(expect, () => sync(wrongKey.space, remote), 'undecodable');
      expect(await wrongKey.view()).toEqual([]);
      const noKey = await lab.device('none');
      await expectSyncError(expect, () => sync(noKey.space, remote), 'encoding-mismatch');
    });

    scenario('a batch of changes from another space is refused', async (lab) => {
      const remote = await lab.remote();
      const stranger = await lab.device('stranger', { space: 'elsewhere' });
      const phone = await lab.device('phone');
      const laptop = await lab.device('laptop');
      await save(stranger, blank('x', 'belongs elsewhere'));
      await sync(stranger.space, remote);
      await save(phone, blank('a', 'belongs here'));
      await sync(phone.space, remote);

      // Someone copies a file from the other space's folder into this one's.
      const [foreign] = await paths(remote, 'elsewhere/changes/');
      await remote.createIfAbsent(`home/changes/${phone.space.device.deviceId}/000000000050-000000000050.json`, (await remote.get(foreign ?? '')) ?? new Uint8Array());

      const result = await sync(laptop.space, remote);
      expect(result.rejectedFiles.length).toBe(1);
      expect(await laptop.view()).toEqual(await phone.view());

      // And a database never changes space.
      const moved = await failure(() => lab.device('phone', { space: 'elsewhere', reopen: phone }));
      expect((moved as { code?: string } | undefined)?.code).toBe('invalid');
    });
  });

  describe('Sync contract: backup, export and moving', () => {
    scenario('a new device restores everything from a backup, under a device ID of its own', async (lab) => {
      const remote = await lab.remote();
      const phone = await lab.device('phone');
      const file = await putBlob(phone.space, Uint8Array.of(4, 5, 6), 'image/png');
      await save(phone, { ...blank('a', 'backed up'), file });
      await save(phone, blank('b', 'deleted before the backup'));
      await discard(phone, 'b');
      const backedUp = await backup(phone.space, remote);
      expect(backedUp.changes.uploaded).toBe(3);
      expect(backedUp.blobs.uploaded).toBe(1);
      expect((await backup(phone.space, remote)).changes.uploaded).toBe(0);

      const replacement = await lab.device('replacement', { wantsBlob: () => true });
      await expectSyncError(expect, async () => restore(replacement.space, await lab.remote()), 'nothing-there');
      const restored = await restore(replacement.space, remote);
      expect(restored.changes.downloaded).toBe(3);
      expect(restored.blobs.downloaded).toBe(1);
      expect(await replacement.view()).toEqual(await phone.view());
      expect(await blobStatus(replacement.space, file.hash)).toBe('available');
      expect(replacement.space.device.deviceId === phone.space.device.deviceId).toBe(false);
    });

    scenario('a space is exported to one file and imported on another device, which can then sync it onwards', async (lab) => {
      const phone = await lab.device('phone');
      const file = await putBlob(phone.space, Uint8Array.of(7, 7, 7), 'image/png');
      await save(phone, { ...blank('a', 'exported'), file });
      await save(phone, blank('b', 'also exported'));
      await edit(phone, 'b', { tags: ['kept'] });
      const exported = await exportSpace(phone.space);
      expect(exportedSpace(exported)).toBe('home');
      // An export leaves no trace on the device: no sync progress is kept for a file.
      const notes = await phone.driver.all('select key from space_state order by key');
      expect((await exportSpace(phone.space)).byteLength).toBe(exported.byteLength);
      expect(await phone.driver.all('select key from space_state order by key')).toEqual(notes);
      expect(notes.map((row) => row['key'])).toEqual(['device', 'space']);

      const laptop = await lab.device('laptop');
      await save(laptop, blank('c', 'already on the laptop'));
      const imported = await importSpace(laptop.space, exported);
      expect(imported.changes.downloaded).toBe(3);
      expect(imported.blobs.downloaded).toBe(1);
      expect((await laptop.view()).length).toBe(3);
      expect(await getRecord(laptop.driver, itemTable, 'b')).toEqual({ ...blank('b', 'also exported'), tags: ['kept'] });
      expect(await blobStatus(laptop.space, file.hash)).toBe('available');
      expect(laptop.space.device.deviceId === phone.space.device.deviceId).toBe(false);
      // Importing the same file again changes nothing.
      expect((await importSpace(laptop.space, exported)).changes.downloaded).toBe(0);

      // What was imported is the laptop's to pass on: a third device gets all of it through a remote.
      const remote = await lab.remote();
      const tablet = await lab.device('tablet');
      await settle([laptop, tablet], remote);
      expect(await tablet.view()).toEqual(await laptop.view());
      expect(await fetchBlob(tablet.space, remote, file.hash)).toBe(true);

      const elsewhere = await lab.device('stranger', { space: 'elsewhere' });
      await expectSyncError(expect, () => importSpace(elsewhere.space, exported), 'nothing-there');
      await expectSyncError(expect, () => importSpace(laptop.space, exported.subarray(0, exported.byteLength - 3)), 'unsupported-format');
    });

    scenario('a space moves to another remote with everything in it, including blobs the device never held', async (lab) => {
      const oldRemote = await lab.remote();
      const newRemote = await lab.remote();
      const phone = await lab.device('phone');
      const laptop = await lab.device('laptop');
      const mine = await putBlob(phone.space, Uint8Array.of(1, 1), 'image/png');
      const theirs = await putBlob(laptop.space, Uint8Array.of(2, 2), 'image/png');
      await save(phone, { ...blank('a', 'from the phone'), file: mine });
      await save(laptop, { ...blank('b', 'from the laptop'), file: theirs });
      await sync(laptop.space, oldRemote);
      await save(phone, blank('c', 'never synced to the old remote'));
      expect(await blobStatus(phone.space, theirs.hash)).toBe('not downloaded');

      const moved = await changeRemote(phone.space, { from: oldRemote, to: newRemote });
      expect(moved.complete).toBe(true);
      expect(moved.missingBlobs).toEqual([]);

      const tablet = await lab.device('tablet');
      await sync(tablet.space, newRemote);
      expect((await tablet.view()).length).toBe(3);
      expect(await tablet.view()).toEqual(await phone.view());
      expect(await fetchBlob(tablet.space, newRemote, mine.hash)).toBe(true);
      expect(await fetchBlob(tablet.space, newRemote, theirs.hash)).toBe(true);

      // The laptop follows to the new remote and has nothing to add but its presence.
      const followed = await sync(laptop.space, newRemote);
      expect(followed.changes.uploaded).toBe(0);
      expect(await laptop.view()).toEqual(await phone.view());
    });
  });
}
