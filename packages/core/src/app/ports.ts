import type { StorageInfo } from '../ports/storage-info.ts';
import type { SpaceSessions } from './sessions.ts';

/**
 * Everything the use cases need from outside. Each shell's composition root supplies all of
 * it, and is the only place that chooses the adapters. A use case takes the ports it needs
 * from this, so add a port here when a use case first needs it.
 */
export interface AppPorts {
  /** The spaces on this device. `openSessions` in storage-sqlite makes this from a `Databases` adapter and a blob store. */
  readonly sessions: SpaceSessions;
  /** Whether the platform will keep the data, and how much room there is. */
  readonly storageInfo: StorageInfo;
}
