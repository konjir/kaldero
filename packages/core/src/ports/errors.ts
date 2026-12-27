/**
 * Why a port call failed, in terms every adapter can report:
 * - `invalid`: the caller passed something the port doesn't accept (bad key, bad SQL, misuse).
 * - `constraint`: the data broke a rule of the store (unique, not null, foreign key).
 * - `closed`: the adapter was used after it was closed.
 * - `read-only`: a write was refused because the store is open for reading only.
 * - `unavailable`: the store can't be reached or is busy. Retrying later may work.
 * - `unknown`: anything else. The original error is in `cause`.
 */
export type PortErrorCode = 'invalid' | 'constraint' | 'closed' | 'read-only' | 'unavailable' | 'unknown';

/** The one error type adapters throw, so callers never depend on a driver's own errors. */
export class PortError extends Error {
  readonly code: PortErrorCode;

  constructor(code: PortErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PortError';
    this.code = code;
  }
}
