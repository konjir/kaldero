import { assertBlobHash, type BlobStore } from '@starter/core';

/** Blobs in a Map. For tests, and for apps before they choose real storage. */
export function memoryBlobStore(): BlobStore {
  const blobs = new Map<string, Uint8Array>();
  return {
    async *list(after) {
      for (const key of [...blobs.keys()].toSorted()) if (after === undefined || key > after) yield { key, cursor: key };
    },
    async get(hash) {
      assertBlobHash(hash);
      return blobs.get(hash)?.slice() ?? null;
    },
    async putIfAbsent(hash, bytes) {
      assertBlobHash(hash);
      if (blobs.has(hash)) return 'exists';
      blobs.set(hash, bytes.slice());
      return 'created';
    },
    async has(hash) {
      assertBlobHash(hash);
      return blobs.has(hash);
    },
    async delete(hash) {
      assertBlobHash(hash);
      blobs.delete(hash);
    },
  };
}
