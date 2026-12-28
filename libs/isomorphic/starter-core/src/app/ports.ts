import type { SpaceSessions, StorageInfo } from '@starter/core';

/**
 * Everything the use cases need from outside. Each shell's composition root supplies all of
 * it, and is the only place that chooses the adapters. The device a shell starts has the two
 * below. A use case takes the ports it needs from this, so add a port here when a use case
 * first needs it.
 */
export interface AppPorts {
  /** The spaces on this device. */
  readonly sessions: SpaceSessions;
  /** Whether the platform will keep the data, and how much room there is. */
  readonly storageInfo: StorageInfo;
}
