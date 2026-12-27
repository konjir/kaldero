import { assertRemotePath, assertRemotePrefix, type RemoteStore } from '@starter/core';
import { join } from 'node:path';
import { createIfAbsent, listFiles, readIfPresent, removeIfPresent } from './files.ts';

// "~" can't appear in a remote path, so this folder is never listed and never collides with one.
const INCOMING = '~incoming';
const SEGMENT = /^[A-Za-z0-9._-]+$/;

/**
 * A remote that is a folder on this machine: a shared drive, a synced folder, or a temporary
 * folder in a test. It proves the sync engine against real files before any cloud adapter exists.
 */
export function folderRemoteStore(folder: string): RemoteStore {
  const pathOf = (path: string): string => {
    assertRemotePath(path);
    return join(folder, ...path.split('/'));
  };
  return {
    async *list(prefix, after) {
      assertRemotePrefix(prefix);
      for (const key of await listFiles(folder, (name) => SEGMENT.test(name))) {
        if (key.startsWith(prefix) && (after === undefined || key > after)) yield { key, cursor: key };
      }
    },
    get: (path) => readIfPresent(pathOf(path)),
    createIfAbsent: (path, bytes) => createIfAbsent(pathOf(path), bytes, join(folder, INCOMING)),
    delete: (path) => removeIfPresent(pathOf(path)),
  };
}
