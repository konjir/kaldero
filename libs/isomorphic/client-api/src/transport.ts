import type { z } from 'zod';
import type { MethodName, MethodsOf } from './methods.ts';

/** What may be told about a failure: enough for the UI to explain it. Never a stack. */
export interface ApiFailure {
  readonly name: string;
  readonly code: string | null;
  readonly message: string;
}

/** The answer to a call, as plain data that survives any transport. */
export type Reply = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: ApiFailure };

/** A failure that came back from the other side of a transport. */
export class ApiError extends Error {
  readonly code: string | null;

  constructor(failure: ApiFailure) {
    super(failure.message);
    this.name = failure.name;
    this.code = failure.code;
  }
}

const refused = (code: string, message: string): Reply => ({ ok: false, error: { name: 'ApiError', code, message } });

/** A failure as a reply. For a transport that fails before it can reach the API. */
export const failed = (error: unknown): Reply => ({ ok: false, error: failureOf(error) });

function failureOf(error: unknown): ApiFailure {
  if (!(error instanceof Error)) return { name: 'Error', code: null, message: 'Something went wrong.' };
  const code = (error as { code?: unknown }).code;
  return { name: error.name, code: typeof code === 'string' ? code : null, message: error.message };
}

type Callable = Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>>;
type Schemas = Record<string, z.ZodType<unknown[]>>;

/**
 * Turns an API into one function that takes a call from outside: an Electron renderer, or
 * another tab. The method name and arguments are untrusted. Only a method that `methods` lists
 * is run, and only with arguments that match its schema. It never throws: a failure is a reply.
 */
export function createHandler<Api>(methods: MethodsOf<Api>, api: Api): (method: unknown, args: unknown) => Promise<Reply> {
  const schemas = methods as Schemas;
  return async (method, args) => {
    if (typeof method !== 'string' || !Object.hasOwn(schemas, method)) return refused('unknown-method', 'There is no such method.');
    const checked = schemas[method]!.safeParse(args);
    // The schema's own message could quote what was sent, so it is not passed on.
    if (!checked.success) return refused('invalid-arguments', `The arguments of ${method} are not valid.`);
    const [group = '', name = ''] = method.split('.');
    try {
      return { ok: true, value: await (api as unknown as Callable)[group]![name]!(...checked.data) };
    } catch (error) {
      return { ok: false, error: failureOf(error) };
    }
  };
}

/**
 * Builds an API from a function that carries a call somewhere else and brings back the reply.
 * The result is a plain object of plain functions, so Electron's context bridge can expose it.
 */
export function createClient<Api>(methods: MethodsOf<Api>, send: (method: MethodName<Api>, args: readonly unknown[]) => Promise<Reply>): Api {
  const client: Callable = {};
  for (const method of Object.keys(methods) as MethodName<Api>[]) {
    const [group = '', name = ''] = method.split('.');
    (client[group] ??= {})[name] = async (...args) => {
      const reply = await send(method, args);
      if (reply.ok) return reply.value;
      throw new ApiError(reply.error);
    };
  }
  return client as unknown as Api;
}
