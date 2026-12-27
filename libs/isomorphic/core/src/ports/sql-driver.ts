/** What can be bound to a statement and read back from a row. Booleans and dates are the caller's to encode. */
export type SqlValue = string | number | Uint8Array | null;

export type SqlRow = Record<string, SqlValue>;

export interface SqlExecutor {
  /** Runs one statement and reports how many rows it changed. */
  run(sql: string, params?: readonly SqlValue[]): Promise<{ changes: number }>;
  /** Runs one statement and returns its rows, or an empty array. */
  all<Row extends SqlRow = SqlRow>(sql: string, params?: readonly SqlValue[]): Promise<Row[]>;
  /** Runs any number of statements without parameters, for migrations. */
  exec(sql: string): Promise<void>;
}

/**
 * One connection to one SQLite database.
 *
 * Behavior every adapter must have:
 * - Text, integers, reals, blobs and null come back as they went in. Integers are JavaScript numbers.
 * - Failures are `PortError`s: `invalid` for bad SQL, `constraint` for a broken constraint,
 *   `closed` after `close()`.
 * - Calls run one at a time, in the order they were made.
 * - `snapshot` returns the whole database as the bytes of a SQLite file. Opening those bytes
 *   gives the same data, which is how a recoverable copy is kept before a migration.
 */
export interface SqlDriver extends SqlExecutor {
  /**
   * Runs `work` in a transaction. Commits when it resolves; rolls back and rethrows when it rejects.
   * Use only `tx` inside `work`. Other calls on the driver wait until the transaction ends, so
   * awaiting one from inside `work` never finishes.
   */
  transaction<T>(work: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  /** The whole database, as the bytes of a SQLite file. An empty database may be zero bytes. */
  snapshot(): Promise<Uint8Array>;
  /** Closes the connection. Closing twice is fine. */
  close(): Promise<void>;
}
