import { ApiError, type Reply } from './reply.ts';

/** Carries a call somewhere and brings back the reply: over IPC, a socket, HTTP, or straight to `compose`'s handler. */
export type Send = (method: string, input: unknown) => Promise<Reply>;

/**
 * The API as an object of functions: `api.notes.create({ title })` sends "notes.create". Give it
 * the type of the modules it reaches, `createClient<ApiOf<typeof modules>>(send)`. Only the type
 * is used, so the UI's bundle holds none of the modules' code. A failure is thrown as an `ApiError`.
 */
export function createClient<Api>(send: Send): Api {
  const moduleNamed = (module: string): object =>
    new Proxy(
      {},
      {
        // An object with a `then` is taken for a promise by `await`, so there is never one.
        get: (_, method) =>
          typeof method !== 'string' || method === 'then'
            ? undefined
            : async (input?: unknown): Promise<unknown> => {
                const reply = await send(`${module}.${method}`, input);
                if (reply.ok) return reply.value;
                throw new ApiError(reply.error);
              },
      },
    );
  const modules = new Map<string, object>();
  return new Proxy(
    {},
    {
      get(_, module) {
        if (typeof module !== 'string' || module === 'then') return undefined;
        const found = modules.get(module) ?? moduleNamed(module);
        modules.set(module, found);
        return found;
      },
    },
  ) as Api;
}
