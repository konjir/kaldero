import type { StorageInfo } from '@starter/core';

/**
 * What the browser says about this origin's storage. Until it is persistent, the browser may
 * clear it when the device runs short of space.
 */
export function webStorageInfo(): StorageInfo {
  return {
    async estimate() {
      const [persistent, { usage, quota }] = await Promise.all([navigator.storage.persisted(), navigator.storage.estimate()]);
      return { persistent, usedBytes: usage ?? null, availableBytes: usage === undefined || quota === undefined ? null : Math.max(0, quota - usage) };
    },
    persist: () => navigator.storage.persist(),
  };
}
