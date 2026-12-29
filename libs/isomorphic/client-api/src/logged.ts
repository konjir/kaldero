import { logEvent, type LogFact } from '@konjir/core';
import type { Handle } from './compose.ts';

/**
 * Wraps a handler so that every call is logged: which method, how it ended and how long it
 * took. Never who called, what they sent or what they got. A server wraps its handler in this.
 */
export function logged(handle: Handle, log: (event: string, facts: Readonly<Record<string, LogFact>>) => void = logEvent): Handle {
  return async (method, input, caller) => {
    const started = performance.now();
    const reply = await handle(method, input, caller);
    const code = reply.ok ? null : reply.error.code;
    // The name of a method that isn't there is text somebody typed, so it is left out.
    log('call', { method: typeof method === 'string' && code !== 'unknown-method' ? method : null, ok: reply.ok, code, ms: Math.round(performance.now() - started) });
    return reply;
  };
}
