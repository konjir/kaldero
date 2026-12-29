import type { SpaceSessions, StorageInfo } from '@konjir/core';

/**
 * Everything the app's methods need from outside. Each shell's composition root supplies all
 * of it, and is the only place that chooses the adapters. The device a shell starts has the two
 * below. A method says which of these it needs in the type of its first parameter, so add a
 * port here when a method first needs it.
 */
export interface AppPorts {
  /** The spaces on this device. */
  readonly sessions: SpaceSessions;
  /** Whether the platform will keep the data, and how much room there is. */
  readonly storageInfo: StorageInfo;
}
