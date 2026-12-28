import type { StorageInfo } from './ports/storage-info.ts';
import type { SpaceSessions } from './sessions.ts';

/**
 * One device's data, open and ready. This is the highest port: an app's use cases are built
 * on a device and know nothing of how it keeps its data. A shell chooses one, and every
 * device passes `deviceContract`.
 */
export interface Device {
  /** The spaces on this device. */
  readonly sessions: SpaceSessions;
  /** Whether the platform will keep the data, and how much room there is. */
  readonly storageInfo: StorageInfo;
  /** Lets go of the data, so that whoever starts the device next finds it as it was left. */
  close(): Promise<void>;
}
