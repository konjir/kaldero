import type { StorageInfo } from '@starter/core';
import { mkdir, readdir, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';

async function sizeOf(folder: string): Promise<number> {
  let bytes = 0;
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) bytes += await sizeOf(path);
    else if (entry.isFile()) bytes += (await stat(path)).size;
  }
  return bytes;
}

/** The app's data folder on disk. Files stay until the person removes them, so it is always persistent. */
export function nodeStorageInfo(folder: string): StorageInfo {
  return {
    async estimate() {
      await mkdir(folder, { recursive: true });
      const disk = await statfs(folder);
      return { persistent: true, usedBytes: await sizeOf(folder), availableBytes: disk.bavail * disk.bsize };
    },
    persist: () => Promise.resolve(true),
  };
}
