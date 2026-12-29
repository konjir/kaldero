/** What may be told about a failure: enough for the caller to explain it. Never a stack. */
export interface ApiFailure {
  readonly name: string;
  readonly code: string | null;
  readonly message: string;
}

/** The answer to a call, as plain data that survives any transport. */
export type Reply = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: ApiFailure };

/** A failure that came back as a reply. */
export class ApiError extends Error {
  readonly code: string | null;

  constructor(failure: ApiFailure) {
    super(failure.message);
    this.name = failure.name;
    this.code = failure.code;
  }
}

/** A call that was refused before anything ran, as a reply. */
export const refused = (code: string, message: string): Reply => ({ ok: false, error: { name: 'ApiError', code, message } });

/** A failure as a reply. For a transport that fails before it can reach the API. */
export function failed(error: unknown): Reply {
  if (!(error instanceof Error)) return { ok: false, error: { name: 'Error', code: null, message: 'Something went wrong.' } };
  const code = (error as { code?: unknown }).code;
  return { ok: false, error: { name: error.name, code: typeof code === 'string' ? code : null, message: error.message } };
}
