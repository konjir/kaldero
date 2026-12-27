import type { ImmutableStore } from '@starter/sync';
import { PortError } from './errors.ts';

/** The SHA-256 of a blob's contents, as 64 lowercase hex characters. It is the blob's name. */
export type BlobHash = string;

/**
 * The blobs of one space, each named by the hash of its contents. SQLite holds only the hash,
 * media type and size; the bytes live here.
 *
 * Behavior every adapter must have:
 * - `putIfAbsent` never overwrites. `get` returns null for a missing blob.
 * - An empty blob is a valid blob. Bytes come back exactly as stored.
 * - `list` yields each hash once, in a stable order, and resumes from a cursor.
 * - `delete` of a missing blob does nothing.
 * - A hash that isn't 64 lowercase hex characters is refused with a `PortError` (`invalid`).
 *   The store doesn't check that the hash matches the bytes; the caller does, with a `Hasher`.
 */
export interface BlobStore extends ImmutableStore<BlobHash, Uint8Array> {
  has(hash: BlobHash): Promise<boolean>;
  delete(hash: BlobHash): Promise<void>;
}

const BLOB_HASH = /^[0-9a-f]{64}$/;

/** For adapters: refuses anything that isn't a well-formed blob hash. */
export function assertBlobHash(hash: string): void {
  if (!BLOB_HASH.test(hash)) throw new PortError('invalid', 'A blob hash is 64 lowercase hex characters.');
}
