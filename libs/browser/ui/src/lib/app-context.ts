import type { StorageApi } from '@starter/core';
import { getContext, setContext } from 'svelte';
import type { Host } from './host.ts';

/** The part of an app's API that the shell's own screens use. Every app's API has it. */
export interface ShellApi {
  readonly storage: StorageApi;
}

/** What every screen can reach: the API, the app's name as the shell was given it, and what hosts the page. */
export interface AppContext<Api extends ShellApi = ShellApi> {
  readonly api: Api;
  readonly appName: string;
  readonly host: Host;
}

const KEY = Symbol('app');

export const setApp = (app: AppContext): AppContext => setContext(KEY, app);
/** An app's own screens ask for its whole API: `getApp<ClientApi>()`. */
export const getApp = <Api extends ShellApi = ShellApi>(): AppContext<Api> => getContext<AppContext<Api>>(KEY);
