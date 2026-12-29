import { deviceOwner, type Sharing } from '@konjir/core';
import type { Handle } from './compose.ts';
import { failed, refused } from './reply.ts';
import { answer, sendOver } from './rpc.ts';

/** An app that is running: what takes its calls, and how to stop it. A shell's composition root returns one. */
export interface Started {
  readonly handle: Handle;
  /** Lets go of everything the app holds. */
  close(): Promise<void>;
}

/**
 * One copy of an app, when several copies run on a device and only one can hold its data. The
 * copy that holds calls `start` and serves every copy's calls, its own included. The others
 * send their calls to it. When it goes, one of the others starts in its place. So every copy
 * works, and there is still only ever one writer.
 *
 * Every copy runs on the person's own device, so the holder answers the others as `deviceOwner`.
 * What one copy asks another is a JSON-RPC request, so copies of different versions, and of
 * different shells, understand each other.
 */
export function share(start: () => Promise<Started>, sharing: Sharing): Started {
  /** Set once this copy holds. */
  let started: Promise<Started> | undefined;
  let held: Handle | undefined;

  const joined = sharing.join(() => {
    const starting = start();
    started = starting;
    const run: Handle = (method, input, caller) => starting.then((app) => app.handle(method, input, caller), failed);
    held = run;
    // Another copy's call arrives as a JSON-RPC request, and is checked like any call from
    // outside: by the handler, against the method's schema.
    return (request) => answer(request, (method, input) => run(method, input, deviceOwner));
  });
  const askHolder = sendOver((request) => sharing.ask(request));

  return {
    async handle(method, input, caller) {
      try {
        await joined;
        if (held !== undefined) return await held(method, input, caller);
        return typeof method === 'string' ? await askHolder(method, input) : refused('unknown-method', 'There is no such method.');
      } catch (error) {
        return failed(error);
      }
    },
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
