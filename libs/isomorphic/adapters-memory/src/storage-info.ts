import type { StorageInfo } from '@starter/core';

/** A platform that keeps data only once asked, and agrees or refuses as the test says. */
export function memoryStorageInfo(options: { grants?: boolean; usedBytes?: number | null; availableBytes?: number | null } = {}): StorageInfo {
  let persistent = false;
  return {
    estimate: () => Promise.resolve({ persistent, usedBytes: options.usedBytes ?? 0, availableBytes: options.availableBytes ?? null }),
    persist() {
      persistent ||= options.grants ?? true;
      return Promise.resolve(persistent);
    },
  };
}
