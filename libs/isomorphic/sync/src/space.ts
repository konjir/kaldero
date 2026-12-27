import type { Change, HlcTimestamp } from './change.ts';
import type { Codec } from './codec.ts';
import type { AnyEntityDefinition, BlobRef, DeletePolicy } from './entity.ts';
import type { FoldTarget } from './fold.ts';
import type { ImmutableStore } from './immutable-store.ts';
import type { ChangeOrder } from './order.ts';

export interface PendingChange {
  /** Where the change sits in this device's log. Positions only grow. */
  readonly position: number;
  readonly change: Change;
}

/** One all-or-nothing piece of work on a space's storage: the log, the view and the engine's notes. */
export interface SpaceTransaction extends FoldTarget {
  /**
   * Adds the changes the log lacks and returns those. With `origin`, also notes that this
   * remote has every one of the given changes, so that they are never uploaded back to it.
   */
  append(changes: readonly Change[], origin?: string): Promise<readonly Change[]>;
  /** Changes this remote is not known to have, in log order, from just after a position. */
  pending(remote: string, after: number, limit: number): Promise<readonly PendingChange[]>;
  /** Every change in the log. */
  changes(): AsyncIterable<Change>;
  /** The latest timestamp in the log, from any device. */
  latestTimestamp(): Promise<HlcTimestamp | undefined>;
  /** The engine's own notes, such as how far a sync has got. */
  getState(key: string): Promise<string | null>;
  setState(key: string, value: string): Promise<void>;
  /** Empties every view table. The log is untouched. */
  clearView(): Promise<void>;
}

/** A device's storage for one space. `storage-sqlite` implements it. */
export interface SpaceStorage {
  readonly spaceId: string;
  /** Made when the space's storage is created on this device, and never copied to another. */
  readonly deviceId: string;
  transaction<T>(work: (tx: SpaceTransaction) => Promise<T>): Promise<T>;
}

/** The blobs a device holds for one space. A `BlobStore` is one. */
export interface LocalBlobs extends ImmutableStore<string, Uint8Array> {
  has(hash: string): Promise<boolean>;
  delete(hash: string): Promise<void>;
}

/**
 * A space on this device, and how it syncs. An app builds one of these and passes it to every
 * operation. The first six fields are what every app supplies. The rest are the variation
 * points: leave them out and the space still syncs correctly.
 */
export interface Space {
  readonly device: SpaceStorage;
  readonly definitions: readonly AnyEntityDefinition[];
  readonly blobs: LocalBlobs;
  readonly hasher: { sha256(bytes: Uint8Array): Promise<string> };
  /** The wall clock, in milliseconds. It may be wrong: the engine only needs devices to agree, which they do. */
  readonly clock: { now(): number };
  readonly ids: { next(): string };

  /** Ordering. Default: hybrid logical clock, then device ID, then change ID. */
  readonly order?: ChangeOrder | undefined;
  /** Deletes. Default: final. A delete beats every edit, whenever it was made. */
  readonly deletes?: DeletePolicy | undefined;
  /** Encoding. Default: none. */
  readonly codec?: Codec | undefined;
  /** Partial sync: which blobs to download along with the changes. Default: none, so blobs come on demand. */
  readonly wantsBlob?: ((blob: BlobRef) => boolean) | undefined;
}
