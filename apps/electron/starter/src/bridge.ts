import type { MethodName, Reply } from '@starter/starter-client-api';

/** The channel every API call travels on, from the page to the main process. */
export const API_CHANNEL = 'api';

/**
 * All that the preload gives the page: one function, which carries a client-api call to the
 * main process and brings back its reply. The reply is plain data, because an error thrown
 * across Electron's context bridge loses everything but its message.
 */
export interface Bridge {
  call(method: MethodName, args: readonly unknown[]): Promise<Reply>;
}

declare global {
  interface Window {
    readonly bridge: Bridge;
  }
}
