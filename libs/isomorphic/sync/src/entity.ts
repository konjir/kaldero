import type { Change } from './change.ts';
import type { Upcasters } from './upcast.ts';

/**
 * How one field combines an incoming value with the value it has. Changes reach it in the
 * engine's total order, whatever order they arrived in, so any pure function gives every
 * device the same result. It must not read a clock, use randomness or change its arguments.
 */
export type MergePolicy<V> = (current: V | undefined, incoming: V) => V;

/** A blob that a record refers to. SQLite holds this; the bytes are in the blob store. */
export interface BlobRef {
  readonly hash: string;
  readonly mediaType: string;
  readonly size: number;
}

/**
 * Everything the engine knows about an entity. It contains no entity names of its own: an app
 * describes each of its entities with one of these.
 */
export interface EntityDefinition<T, K extends string = string> {
  readonly name: string;
  /** Bump it when the shape of the fields changes, and add an upcaster from the old version. */
  readonly schemaVersion: number;
  keyOf(record: T): K;
  /** Turns merged fields into a record, or throws if they don't make a valid one. */
  parse(input: unknown): T;
  readonly upcasters: Upcasters;
  /** Per field. A field without a policy takes the latest value. */
  readonly merge?: { readonly [F in keyof T]?: MergePolicy<T[F]> };
  /** The blobs a record refers to, so that they are uploaded before the change that mentions them. */
  blobsOf?(record: T): readonly BlobRef[];
}

/** Declares an entity. It only returns its argument, so that the record type is inferred from `parse`. */
export function defineEntity<T, K extends string = string>(definition: EntityDefinition<T, K>): EntityDefinition<T, K> {
  return definition;
}

/** An entity definition whose record type the engine doesn't need to know. Every `EntityDefinition<T>` is one. */
export interface AnyEntityDefinition {
  readonly name: string;
  readonly schemaVersion: number;
  keyOf(record: never): string;
  parse(input: unknown): unknown;
  readonly upcasters: Upcasters;
  readonly merge?: Readonly<Record<string, ((current: never, incoming: never) => unknown) | undefined>>;
  blobsOf?(record: never): readonly BlobRef[];
}

/**
 * What a delete means. A delete is a tombstone that stays in the log for good, so an edit
 * ordered before it can never bring the record back, however late that edit arrives.
 *
 * The policy decides about edits ordered after the delete. By default there is no way back:
 * once deleted, always deleted. To make the record again, save it under a new ID.
 */
export interface DeletePolicy {
  /** Whether this put, ordered after the delete, brings the record back. */
  restores(put: Change, tombstone: Change): boolean;
}

/** The default. Once deleted, always deleted, on every device, whatever arrives later. */
export const deletesAreFinal: DeletePolicy = { restores: () => false };

/**
 * An edit ordered after the delete brings the record back, with the fields it had. That
 * includes an edit made later on a device that had not yet seen the delete: nothing in a
 * change says what its author had seen. So a delete on one device can be undone by an
 * unknowing edit on another.
 */
export const restoreOnLaterEdit: DeletePolicy = { restores: () => true };
