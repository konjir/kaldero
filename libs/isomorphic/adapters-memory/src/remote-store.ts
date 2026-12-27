import { assertRemotePath, assertRemotePrefix, type RemoteStore } from '@starter/core';

/** A remote that is a Map. Two simulated devices that share one instance can sync through it. */
export function memoryRemoteStore(): RemoteStore {
  const files = new Map<string, Uint8Array>();
  return {
    async *list(prefix, after) {
      assertRemotePrefix(prefix);
      for (const key of [...files.keys()].toSorted()) if (key.startsWith(prefix) && (after === undefined || key > after)) yield { key, cursor: key };
    },
    async get(path) {
      assertRemotePath(path);
      return files.get(path)?.slice() ?? null;
    },
    async createIfAbsent(path, bytes) {
      assertRemotePath(path);
      if (files.has(path)) return 'exists';
      files.set(path, bytes.slice());
      return 'created';
    },
    async delete(path) {
      assertRemotePath(path);
      files.delete(path);
    },
  };
}
