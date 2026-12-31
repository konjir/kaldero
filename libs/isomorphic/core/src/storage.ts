import { exportedSpace, exportSpace, importSpace } from '@konjir/sync';
import { z } from './zod.ts';
import { bytes, defineModule, method, type ApiOf } from './module.ts';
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

/** What the storage use cases need from outside. Every app's ports include these, and a `Device` has both. */
export interface StoragePorts {
  /** The spaces on this device. */
  readonly sessions: SpaceSessions;
  /** Whether the platform will keep the data, and how much room there is. */
  readonly storageInfo: StorageInfo;
}

const nothing = z.strictObject({});

/**
 * What the settings screen does with the data on this device. Every app has these use cases,
 * as the `storage` module of its API.
 */
export const storage = defineModule({
  status: method({
    description: 'Says which space and device this is, how much room the data takes, and whether it can be changed.',
    input: nothing,
    async run({ sessions, storageInfo }: StoragePorts): Promise<StorageStatus> {
      const { space, writable } = sessions.current();
      return { ...(await storageInfo.estimate()), spaceId: space.device.spaceId, deviceId: space.device.deviceId, writable };
    },
  }),

  persist: method({
    description: 'Asks the platform to keep the data until the person removes it, and says whether it agreed.',
    input: nothing,
    run: ({ storageInfo }: StoragePorts): Promise<boolean> => storageInfo.persist(),
  }),

  exportData: method({
    description: 'Gives everything in the current space, as the bytes of one file.',
    input: nothing,
    run: ({ sessions }: StoragePorts): Promise<Uint8Array> => exportSpace(sessions.current().space),
  }),

  /**
   * A file from the current space is merged into it. A file from another space opens that
   * space and shows it instead, since nothing may cross from one space to another. If anything
   * fails, the device shows what it showed before.
   */
  importData: method({
    description: 'Adds the data of an exported file to this device.',
    input: z.strictObject({ file: bytes }),
    async run({ sessions }: StoragePorts, { file }): Promise<ImportSummary> {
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
  }),
});

/** The storage module, as a caller sees it. */
export type StorageApi = ApiOf<{ storage: typeof storage }>['storage'];
