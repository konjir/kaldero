import type { Exchange } from '@konjir/client-api';

/** The channel every API call travels on, from the page to the main process. */
export const API_CHANNEL = 'api';

/**
 * All that the preload gives the page: one function, which carries a JSON-RPC request to the
 * app in the main process and brings back its response. A failure is in the response, because
 * an error thrown across Electron's context bridge loses everything but its message.
 */
export interface Bridge {
  readonly call: Exchange;
}

declare global {
  interface Window {
    readonly bridge: Bridge;
  }
}
