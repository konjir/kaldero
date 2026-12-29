import { fromText, PortError, toText } from '@konjir/core';
import type { Exchange } from './rpc.ts';

export interface OverHttpOptions {
  /** The token that says who is calling, asked for before each call. Null or left out: nobody is signed in. */
  readonly token?: () => string | null | Promise<string | null>;
  /** The `fetch` to use, when it is not the runtime's own. */
  readonly fetch?: (url: string, request: RequestInit) => Promise<Response>;
}

/**
 * Carries each message to a server as one HTTP request, and brings back its answer:
 * `createClient<Api>(sendOver(overHttp(url)))`. The other side is `httpHost` in the `http` library.
 */
export function overHttp(url: string, { token, fetch: ask = fetch }: OverHttpOptions = {}): Exchange {
  return async (message) => {
    const bearer = await token?.();
    let response: Response;
    try {
      response = await ask(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) }, body: toText(message) });
    } catch (error) {
      throw new PortError('unavailable', 'The server can’t be reached. Try again.', { cause: error });
    }
    // Anything that is not JSON did not come from the host: a proxy's error page, or a wrong address.
    if (response.headers.get('content-type')?.startsWith('application/json') !== true) throw new PortError('unavailable', `The server could not answer (HTTP ${response.status}).`);
    return fromText(await response.text());
  };
}
