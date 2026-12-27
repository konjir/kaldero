import type { PortErrorCode, SqlValue } from '@starter/core';

/** What the page asks the storage worker to do. `db` is the handle that `sql.open` returned. */
export type Request =
  | { op: 'sql.open'; name: string; snapshot?: Uint8Array }
  | { op: 'sql.run' | 'sql.all'; db: number; sql: string; params: readonly SqlValue[] }
  | { op: 'sql.exec'; db: number; sql: string }
  | { op: 'sql.serialize' | 'sql.close'; db: number }
  | { op: 'sql.names' }
  | { op: 'sql.delete'; name: string }
  | { op: 'blob.list' | 'blob.clear'; store: string }
  | { op: 'blob.get' | 'blob.has' | 'blob.delete'; store: string; hash: string }
  | { op: 'blob.put'; store: string; hash: string; bytes: Uint8Array };

export type Reply = { id: number; ok: true; value: unknown } | { id: number; ok: false; code: PortErrorCode; message: string };
