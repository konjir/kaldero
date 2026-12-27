import type { BlobHash } from './blob-store.ts';

export interface Hasher {
  /** The SHA-256 of the bytes, as 64 lowercase hex characters. */
  sha256(bytes: Uint8Array): Promise<BlobHash>;
}
