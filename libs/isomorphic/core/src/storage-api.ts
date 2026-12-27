import { exportedSpace, exportSpace, importSpace } from '@starter/sync';
import type { StorageEstimate, StorageInfo } from './ports/storage-info.ts';
import type { SpaceSessions } from './sessions.ts';

export interface StorageStatus extends StorageEstimate {
  readonly spaceId: string;
  readonly deviceId: string;
  /** False when the data was written by a newer version of the app, and so can only be read. */
  readonly writable: boolean;
}

export interface ImportSummary {
  /** Changes the file held that this device didn't have. */
  readonly changes: number;
  readonly blobs: number;
  /** Changes written by a newer version of the app. They are kept, and applied once this app is updated. */
  readonly held: number;
  /** True when the file held another space, which is now the one this device shows. */
  readonly switchedSpace: boolean;
}

/** What the storage use cases need from outside. Every app's ports include these. */
export interface StoragePorts {
  /** The spaces on this device. `openSessions` in storage-sqlite makes this from a `Databases` adapter and a blob store. */
  readonly sessions: SpaceSessions;
  /** Whether the platform will keep the data, and how much room there is. */
  readonly storageInfo: StorageInfo;
}

/** What the settings screen does with the data on this device. Every app has these use cases, as the `storage` group of its API. */
export function storageApi({ sessions, storageInfo }: StoragePorts) {
  return {
    async status(): Promise<StorageStatus> {
      const { space, writable } = sessions.current();
      return { ...(await storageInfo.estimate()), spaceId: space.device.spaceId, deviceId: space.device.deviceId, writable };
    },

    persist: (): Promise<boolean> => storageInfo.persist(),

    /** Everything in the current space, as the bytes of one file. */
    exportData: (): Promise<Uint8Array> => exportSpace(sessions.current().space),

    /**
     * Adds a file's data to this device. A file from the current space is merged into it. A
     * file from another space opens that space and shows it instead, since nothing may cross
     * from one space to another. If anything fails, the device shows what it showed before.
     */
    async importData(file: Uint8Array): Promise<ImportSummary> {
      const spaceId = exportedSpace(file);
      const current = sessions.current();
      const switchedSpace = spaceId !== current.space.device.spaceId;
      const target = switchedSpace ? await sessions.open(spaceId) : current;
      try {
        const result = await importSpace(target.space, file);
        if (switchedSpace) await sessions.makeCurrent(target);
        return { changes: result.changes.downloaded, blobs: result.blobs.downloaded, held: result.held, switchedSpace };
      } catch (error) {
        if (switchedSpace) await sessions.discard(target);
        throw error;
      }
    },
  };
}

export type StorageApi = ReturnType<typeof storageApi>;
