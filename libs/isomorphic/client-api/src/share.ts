import type { Sharing } from '@starter/core';
import type { MethodsOf } from './methods.ts';
import { createClient, createHandler, failed, type Reply } from './transport.ts';

/** An API that is running, and how to stop it. A shell's composition root returns one. */
export interface Started<Api> {
  readonly api: Api;
  /** Lets go of everything the API holds. */
  close(): Promise<void>;
}

/**
 * The API for one copy of an app, when several copies run on a device and only one can hold
 * its data. The copy that holds calls `start` and serves every copy's calls, its own
 * included. The others send their calls to it. When it goes, one of the others starts in its
 * place. So every copy works, and there is still only ever one writer.
 */
export function share<Api>(methods: MethodsOf<Api>, start: () => Promise<Started<Api>>, sharing: Sharing): Started<Api> {
  /** Set once this copy holds. */
  let started: Promise<Started<Api>> | undefined;
  let handle: ((method: unknown, args: unknown) => Promise<Reply>) | undefined;

  const joined = sharing.join(() => {
    const starting = start();
    const ready = starting.then(({ api }) => createHandler(methods, api));
    started = starting;
    const run = (method: unknown, args: unknown): Promise<Reply> => ready.then((handler) => handler(method, args), failed);
    handle = run;
    // Another copy's call is checked like any call from outside: by the handler, against the method schemas.
    return (request) => {
      const { method, args } = (request ?? {}) as { method?: unknown; args?: unknown };
      return run(method, args);
    };
  });

  const api = createClient<Api>(methods, async (method, args) => {
    try {
      await joined;
      return await (handle?.(method, args) ?? (sharing.ask({ method, args }) as Promise<Reply>));
    } catch (error) {
      return failed(error);
    }
  });

  return {
    api,
    async close() {
      await joined.catch(() => undefined);
      // A copy that could not start has nothing to close.
      const running = await started?.catch(() => undefined);
      // The data is let go of before the place is, so that the next holder finds it closed.
      try {
        await running?.close();
      } finally {
        await sharing.leave();
      }
    },
  };
}
