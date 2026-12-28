// The API the app's UI calls, and the two ends that carry a call to it across a boundary.
import { createClient as clientFor, createHandler as handlerFor, share as shareOf, type Reply, type Started } from '@starter/client-api';
import type { Sharing } from '@starter/core';
import { methods, type ClientApi, type MethodName } from './methods.ts';

export { ApiError, failed, type ApiFailure, type Reply, type Started } from '@starter/client-api';
export { methods, type ClientApi, type MethodName } from './methods.ts';

/**
 * Turns the API into one function that takes a call from outside: an Electron renderer, or
 * another tab. Only a known method is run, and only with arguments that match its schema.
 */
export const createHandler = (api: ClientApi): ((method: unknown, args: unknown) => Promise<Reply>) => handlerFor<ClientApi>(methods, api);

/** Builds the API from a function that carries a call somewhere else and brings back the reply. */
export const createClient = (send: (method: MethodName, args: readonly unknown[]) => Promise<Reply>): ClientApi => clientFor<ClientApi>(methods, send);

/**
 * The API for one copy of the app, when several run on a device. The copy that holds the data
 * starts the API and serves the others, and another takes over when it goes.
 */
export const share = (start: () => Promise<Started<ClientApi>>, sharing: Sharing): Started<ClientApi> => shareOf<ClientApi>(methods, start, sharing);
