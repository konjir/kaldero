import type { Change } from './change.ts';
import type { AnyEntityDefinition, BlobRef, EntityDefinition } from './entity.ts';
import { SyncError } from './errors.ts';
import { fold } from './fold.ts';
import { createHlc } from './hlc.ts';
import { reduceRecord } from './reduce.ts';
import type { Space, SpaceTransaction } from './space.ts';

type Fields = Readonly<Record<string, unknown>>;

function same(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null || Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Object.keys(left);
  return leftKeys.length === Object.keys(right).length && leftKeys.every((key) => same((left as Fields)[key], (right as Fields)[key]));
}

function known(space: Space, definition: { readonly name: string }): AnyEntityDefinition {
  const found = space.definitions.find((candidate) => candidate.name === definition.name);
  if (found === undefined) throw new SyncError('invalid-setup', `The space has no definition for the entity "${definition.name}".`);
  return found;
}

/** Logs one change made on this device and brings the view up to date, in the caller's transaction. */
async function record(space: Space, tx: SpaceTransaction, definition: AnyEntityDefinition, entityId: string, operation: Change['operation'], fields: Fields): Promise<void> {
  const change: Change = {
    id: space.ids.next(),
    deviceId: space.device.deviceId,
    timestamp: createHlc(space.clock, await tx.latestTimestamp()).now(),
    schemaVersion: definition.schemaVersion,
    entity: definition.name,
    entityId,
    operation,
    fields,
  };
  await tx.append([change]);
  await fold({ changes: [change], definitions: [definition], target: tx, order: space.order, deletes: space.deletes });
}

/**
 * Saves a record: logs the fields that differ from what the device has, and updates the view,
 * in one transaction. A field left out of the record is left as it is; to clear one, set it to null.
 *
 * Fails with the code `deleted`, and saves nothing, when the record was deleted and the space's
 * delete policy doesn't let this save bring it back. Save it under a new ID.
 */
export async function put<T>(space: Space, definition: EntityDefinition<T>, input: T): Promise<T> {
  const entity = known(space, definition);
  const saved = definition.parse(input);
  const entityId = definition.keyOf(saved);
  await space.device.transaction(async (tx) => {
    const before = reduceRecord(entity, await tx.history(entity.name, entityId), space);
    const current = before.record as Fields | null;
    const fields = Object.fromEntries(Object.entries(saved as Fields).filter(([name, value]) => value !== undefined && (current === null || !same(current[name], value))));
    if (current === null || Object.keys(fields).length > 0) await record(space, tx, entity, entityId, 'put', fields);
    // Throwing undoes the transaction, so nothing is logged. Better than returning a record that was not saved.
    if (before.deleted && reduceRecord(entity, await tx.history(entity.name, entityId), space).deleted) {
      throw new SyncError('deleted', 'This record was deleted, and deletes are final in this space. Save it under a new ID.');
    }
  });
  return saved;
}

/**
 * Logs a change to some fields without reading the record first. For fields whose merge policy
 * takes something other than the new value, such as an amount to add. A change to a record
 * that is deleted for good is logged and has no effect.
 */
export async function patch<T>(space: Space, definition: EntityDefinition<T>, entityId: string, fields: { readonly [F in keyof T]?: unknown }): Promise<void> {
  const entity = known(space, definition);
  await space.device.transaction((tx) => record(space, tx, entity, entityId, 'put', fields));
}

/** Deletes a record by logging a tombstone. Does nothing if the device has no such record. */
export async function remove(space: Space, definition: { readonly name: string }, entityId: string): Promise<void> {
  const entity = known(space, definition);
  await space.device.transaction(async (tx) => {
    const history = await tx.history(entity.name, entityId);
    const current = reduceRecord(entity, history, space);
    if (history.length > 0 && !current.deleted) await record(space, tx, entity, entityId, 'delete', {});
  });
}

/** Stores a blob on this device and returns what a record keeps about it. */
export async function putBlob(space: Space, bytes: Uint8Array, mediaType: string): Promise<BlobRef> {
  const hash = await space.hasher.sha256(bytes);
  await space.blobs.putIfAbsent(hash, bytes);
  return { hash, mediaType, size: bytes.byteLength };
}

/** Whether a blob's bytes are on this device. A blob that was skipped or evicted is "not downloaded". */
export async function blobStatus(space: Space, hash: string): Promise<'available' | 'not downloaded'> {
  return (await space.blobs.has(hash)) ? 'available' : 'not downloaded';
}
