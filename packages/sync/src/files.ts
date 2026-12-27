import type { Change } from './change.ts';
import type { Codec } from './codec.ts';
import { SyncError } from './errors.ts';
import { isHlcTimestamp } from './hlc.ts';
import type { Cursor, ImmutableStore, Listed } from './immutable-store.ts';

/**
 * The files of a remote, or of anything that can stand in for one: a cloud folder, a local
 * folder, an export file. A `RemoteStore` is one. The engine never overwrites or deletes.
 */
export interface RemoteFiles {
  /** Paths that start with the prefix, in ascending order. */
  list(prefix: string, after?: Cursor): AsyncIterable<Listed<string>>;
  get(path: string): Promise<Uint8Array | null>;
  createIfAbsent(path: string, bytes: Uint8Array): Promise<'created' | 'exists'>;
}

// ---- Where things are on a remote --------------------------------------------------------------
//
//   <space>/space.json                          what this space is and how it is synced
//   <space>/devices/<device>.json               one per device that has written here
//   <space>/changes/<device>/<first>-<last>.json   a batch of changes, written by that device
//   <space>/blobs/<hash, first two>/<hash>      a blob

export const FORMAT = 1;
const ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const HASH = /^[0-9a-f]{64}$/;
const POSITION_DIGITS = 12;

export function assertId(id: string, what: string): void {
  if (!ID.test(id)) throw new SyncError('invalid-setup', `A ${what} ID is letters, digits, ".", "_" or "-".`);
}

export const spaceFile = (space: string): string => `${space}/space.json`;
export const devicesFolder = (space: string): string => `${space}/devices/`;
export const deviceFile = (space: string, device: string): string => `${space}/devices/${device}.json`;
export const changesFolder = (space: string, device: string): string => `${space}/changes/${device}/`;
export const blobsFolder = (space: string): string => `${space}/blobs/`;
const pad = (position: number): string => String(position).padStart(POSITION_DIGITS, '0');
export const batchName = (first: number, last: number): string => `${pad(first)}-${pad(last)}.json`;

export function batchRange(name: string): { first: number; last: number } {
  const match = /^(\d+)-(\d+)\.json$/.exec(name);
  if (match === null) throw new SyncError('invalid-setup', 'This is not the name of a batch of changes.');
  return { first: Number(match[1]), last: Number(match[2]) };
}

const utf8 = new TextEncoder();
const text = new TextDecoder();
export const toBytes = (value: unknown): Uint8Array => utf8.encode(JSON.stringify(value));

export function fromBytes(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(text.decode(bytes));
  } catch {
    return undefined;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// ---- space.json ---------------------------------------------------------------------------------

export interface SpaceFile {
  readonly format: number;
  readonly space: string;
  /** Made up by the first device to use this remote. Tells one remote from another. */
  readonly remote: string;
  readonly order: string;
  readonly encoding: string;
}

export function readSpaceFile(bytes: Uint8Array): SpaceFile {
  const value = fromBytes(bytes);
  if (!isObject(value) || typeof value['format'] !== 'number') throw new SyncError('unsupported-format', 'This is not a space this app can read.');
  if (value['format'] > FORMAT) throw new SyncError('unsupported-format', 'This space was written by a newer version of the app. Update the app to sync with it.');
  const { space, remote, order, encoding } = value;
  if (typeof space !== 'string' || typeof remote !== 'string' || typeof order !== 'string' || typeof encoding !== 'string') {
    throw new SyncError('unsupported-format', 'This is not a space this app can read.');
  }
  return { format: value['format'], space, remote, order, encoding };
}

// ---- Batches of changes -------------------------------------------------------------------------

export function isChange(value: unknown): value is Change {
  return (
    isObject(value) &&
    typeof value['id'] === 'string' &&
    value['id'] !== '' &&
    typeof value['deviceId'] === 'string' &&
    isHlcTimestamp(value['timestamp']) &&
    Number.isInteger(value['schemaVersion']) &&
    (value['schemaVersion'] as number) >= 1 &&
    typeof value['entity'] === 'string' &&
    typeof value['entityId'] === 'string' &&
    (value['operation'] === 'put' || value['operation'] === 'delete') &&
    isObject(value['fields'])
  );
}

export const writeBatch = (space: string, device: string, changes: readonly Change[]): Uint8Array => toBytes({ format: FORMAT, space, device, changes });

/**
 * The changes in a batch, or undefined when the file is not a well-formed batch for this space.
 * A file from another space is refused here: nothing crosses from one space to another.
 */
export function readBatch(bytes: Uint8Array, space: string): readonly Change[] | undefined {
  const value = fromBytes(bytes);
  if (!isObject(value) || value['format'] !== FORMAT || value['space'] !== space) return undefined;
  const changes = value['changes'];
  return Array.isArray(changes) && changes.every(isChange) ? changes : undefined;
}

// ---- Remote files as immutable stores -----------------------------------------------------------

export interface RemoteItems extends ImmutableStore<string, Uint8Array> {
  has(key: string): Promise<boolean>;
}

/**
 * Some of a remote's files as an immutable store of decoded content. The codec is applied
 * here, so everything above this sees plain bytes.
 */
function remoteItems(remote: RemoteFiles, codec: Codec, folder: string, pathOf: (key: string) => string, keyOf: (path: string) => string | undefined): RemoteItems {
  return {
    async *list(after) {
      for await (const { key: path, cursor } of remote.list(folder, after)) {
        const key = keyOf(path);
        if (key !== undefined) yield { key, cursor };
      }
    },
    async has(key) {
      const path = pathOf(key);
      for await (const listed of remote.list(path)) return listed.key === path;
      return false;
    },
    async get(key) {
      const bytes = await remote.get(pathOf(key));
      return bytes === null ? null : codec.decode(bytes);
    },
    async putIfAbsent(key, value) {
      return remote.createIfAbsent(pathOf(key), await codec.encode(value));
    },
  };
}

/** One device's batches of changes on a remote, keyed by file name. */
export function remoteBatches(remote: RemoteFiles, codec: Codec, space: string, device: string): RemoteItems {
  const folder = changesFolder(space, device);
  return remoteItems(
    remote,
    codec,
    folder,
    (name) => `${folder}${name}`,
    (path) => path.slice(folder.length),
  );
}

/** A space's blobs on a remote, keyed by hash. */
export function remoteBlobs(remote: RemoteFiles, codec: Codec, space: string): RemoteItems {
  const folder = blobsFolder(space);
  return remoteItems(
    remote,
    codec,
    folder,
    (hash) => `${folder}${hash.slice(0, 2)}/${hash}`,
    (path) => {
      const hash = path.slice(path.lastIndexOf('/') + 1);
      return HASH.test(hash) ? hash : undefined;
    },
  );
}

/** The devices that have written to a space on a remote. */
export async function remoteDevices(remote: RemoteFiles, space: string): Promise<string[]> {
  const folder = devicesFolder(space);
  const devices: string[] = [];
  for await (const { key } of remote.list(folder)) if (key.endsWith('.json')) devices.push(key.slice(folder.length, -'.json'.length));
  return devices;
}

/** The spaces a remote holds. A new device uses this to find the space to join. */
export async function remoteSpaces(remote: RemoteFiles): Promise<string[]> {
  const spaces: string[] = [];
  for await (const { key } of remote.list('')) {
    const [space, file, ...deeper] = key.split('/');
    if (space !== undefined && file === 'space.json' && deeper.length === 0) spaces.push(space);
  }
  return spaces;
}

/** Just these items of a store. Lets `replicate` copy a known few without listing the whole store. */
export function only<T>(store: ImmutableStore<string, T>, keys: Iterable<string>): ImmutableStore<string, T> {
  const wanted = [...new Set(keys)].toSorted();
  return {
    async *list(after) {
      for (const key of wanted) if (after === undefined || key > after) yield { key, cursor: key };
    },
    get: (key) => store.get(key),
    putIfAbsent: (key, value) => store.putIfAbsent(key, value),
    ...(store.has === undefined ? {} : { has: (key: string) => store.has!(key) }),
  };
}
