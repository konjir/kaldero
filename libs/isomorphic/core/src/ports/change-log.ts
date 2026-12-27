import type { Change, Cursor } from '@starter/sync';

export interface LoggedChange {
  readonly change: Change;
  /** The position just after this change. */
  readonly cursor: Cursor;
}

/**
 * The changes of one space, in the order this device learned of them. The log is the source
 * of truth: the SQLite tables are a view that can be rebuilt from it.
 *
 * Behavior every adapter must have:
 * - `append` is idempotent: a change whose ID is already logged is skipped, not duplicated.
 * - `read` yields changes in the order they were appended, and resumes from a cursor.
 * - A change comes back exactly as it was appended, including nested and empty field values.
 */
export interface ChangeLog {
  append(changes: readonly Change[]): Promise<void>;
  has(id: string): Promise<boolean>;
  read(after?: Cursor): AsyncIterable<LoggedChange>;
}
