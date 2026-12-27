/** A hybrid logical clock timestamp, encoded so that comparing the strings compares the times. */
export type HlcTimestamp = string;

export type ChangeOperation = 'put' | 'delete';

/**
 * One domain change: the unit that is logged, synced and folded into current state.
 * A change never changes once written. This is our own record of what the app did,
 * not SQLite's write-ahead log.
 */
export interface Change {
  readonly id: string;
  /** The device that made the change. An import creates a new device ID. */
  readonly deviceId: string;
  readonly timestamp: HlcTimestamp;
  /** The entity's schema version when the change was written. Upcasters bring it forward. */
  readonly schemaVersion: number;
  readonly entity: string;
  readonly entityId: string;
  readonly operation: ChangeOperation;
  /** The fields this change set, by name. Empty for a delete. Values are JSON. */
  readonly fields: Readonly<Record<string, unknown>>;
}
