import { assertBlobHash, type BlobStore } from '@starter/core';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createIfAbsent, listFiles, readIfPresent, removeIfPresent } from './files.ts';

const HASH = /^[0-9a-f]{64}$/;
const SHARD = /^[0-9a-f]{2}$/;

/**
 * Blobs as files in a folder, one per blob, named by its hash. The first two characters of the
 * hash name a subfolder, so that no folder grows too large to list quickly.
 */
export function fileBlobStore(folder: string): BlobStore {
  const pathOf = (hash: string): string => {
    assertBlobHash(hash);
    return join(folder, hash.slice(0, 2), hash);
  };
  return {
    async *list(after) {
      const files = await listFiles(folder, (name) => HASH.test(name) || SHARD.test(name));
      for (const file of files) {
        const key = file.slice(file.lastIndexOf('/') + 1);
        if (HASH.test(key) && (after === undefined || key > after)) yield { key, cursor: key };
      }
    },
    get: (hash) => readIfPresent(pathOf(hash)),
    putIfAbsent: (hash, bytes) => createIfAbsent(pathOf(hash), bytes, join(folder, 'incoming')),
    async has(hash) {
      const path = pathOf(hash);
      return stat(path).then(
        (found) => found.isFile(),
        () => false,
      );
    },
    delete: (hash) => removeIfPresent(pathOf(hash)),
  };
}
