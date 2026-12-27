export type SyncErrorCode =
  /** The two sides order changes differently, so they would not reach the same result. */
  | 'order-mismatch'
  /** The two sides encode files differently. */
  | 'encoding-mismatch'
  /** The other side holds a different space. */
  | 'space-mismatch'
  /** A file could not be decoded: most likely the wrong key. */
  | 'undecodable'
  /** The other side was written by a newer version of the engine. */
  | 'unsupported-format'
  /** The other side holds no data for this space. */
  | 'nothing-there'
  /** The space is set up wrongly, for example an entity without a definition. */
  | 'invalid-setup'
  /** The record was deleted, and the space's delete policy doesn't let this save bring it back. */
  | 'deleted';

/** Why the engine refused to go on. Its message never contains user data. */
export class SyncError extends Error {
  readonly code: SyncErrorCode;

  constructor(code: SyncErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SyncError';
    this.code = code;
  }
}
