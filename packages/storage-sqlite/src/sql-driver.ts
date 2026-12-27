import { createMutex, PortError, type PortErrorCode, type SqlDriver, type SqlExecutor, type SqlRow, type SqlValue } from '@starter/core';

type MaybePromise<T> = T | Promise<T>;

/**
 * The little a SQLite binding has to supply. `createSqlDriver` adds everything the `SqlDriver`
 * port promises on top: one call at a time, transactions, the closed state and `PortError`s.
 * So a new SQLite binding is a few lines, and they all behave the same.
 */
export interface SqlConnection {
  /** Runs one statement and returns the number of rows it changed. */
  run(sql: string, params: readonly SqlValue[]): MaybePromise<number>;
  all(sql: string, params: readonly SqlValue[]): MaybePromise<SqlRow[]>;
  exec(sql: string): MaybePromise<void>;
  /** The database as the bytes of a SQLite file. */
  serialize(): MaybePromise<Uint8Array>;
  close(): MaybePromise<void>;
  /** Says what one of this binding's own errors means. */
  errorCode(error: unknown): PortErrorCode;
}

/** For bindings: what SQLite's primary result code means as a `PortError` code. */
export function sqliteErrorCode(resultCode: number): PortErrorCode {
  switch (resultCode & 0xff) {
    case 19: // SQLITE_CONSTRAINT
      return 'constraint';
    case 1: // SQLITE_ERROR: bad SQL, or a table or column that isn't there
    case 20: // SQLITE_MISMATCH
    case 21: // SQLITE_MISUSE
    case 25: // SQLITE_RANGE: wrong number of parameters
      return 'invalid';
    case 8: // SQLITE_READONLY
      return 'read-only';
    case 5: // SQLITE_BUSY
    case 6: // SQLITE_LOCKED
      return 'unavailable';
    default:
      return 'unknown';
  }
}

export function createSqlDriver(connection: SqlConnection): SqlDriver {
  const oneAtATime = createMutex();
  let closed = false;

  const attempt = async <T>(action: () => MaybePromise<T>): Promise<T> => {
    try {
      return await action();
    } catch (error) {
      if (error instanceof PortError) throw error;
      throw new PortError(connection.errorCode(error), error instanceof Error ? error.message : String(error), { cause: error });
    }
  };

  /** An executor that works only while `check` passes. */
  const executor = (check: () => void): SqlExecutor => ({
    run: (sql, params = []) => attempt(async () => (check(), { changes: await connection.run(sql, params) })),
    all: <Row extends SqlRow>(sql: string, params: readonly SqlValue[] = []) => attempt(async () => (check(), (await connection.all(sql, params)) as Row[])),
    exec: (sql) => attempt(async () => (check(), await connection.exec(sql))),
  });

  const assertOpen = (): void => {
    if (closed) throw new PortError('closed', 'The database connection is closed.');
  };
  const direct = executor(assertOpen);

  return {
    run: (sql, params) => oneAtATime(() => direct.run(sql, params)),
    all: <Row extends SqlRow>(sql: string, params?: readonly SqlValue[]) => oneAtATime(() => direct.all<Row>(sql, params)),
    exec: (sql) => oneAtATime(() => direct.exec(sql)),
    transaction: (work) =>
      oneAtATime(async () => {
        // A plain "begin" takes no write lock until the first write, so a database that is open for
        // reading only (one a newer app wrote) can still be read inside a transaction.
        await direct.exec('begin');
        let ended = false;
        const tx = executor(() => {
          assertOpen();
          if (ended) throw new PortError('invalid', 'This transaction has ended. Use its handle only inside the function given to transaction().');
        });
        try {
          const result = await work(tx);
          await direct.exec('commit');
          return result;
        } catch (error) {
          // The work's error is the one to report, even if the rollback fails too.
          await direct.exec('rollback').catch(() => undefined);
          throw error;
        } finally {
          ended = true;
        }
      }),
    snapshot: () => oneAtATime(() => attempt(async () => (assertOpen(), await connection.serialize()))),
    close: () =>
      oneAtATime(async () => {
        if (closed) return;
        closed = true;
        await attempt(() => connection.close());
      }),
  };
}
