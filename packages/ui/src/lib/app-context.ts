import type { ClientApi } from '@starter/client-api';
import { getContext, setContext } from 'svelte';

/** What every screen can reach: the API, and the app's name as the shell was given it. */
export interface AppContext {
  readonly api: ClientApi;
  readonly appName: string;
}

const KEY = Symbol('app');

export const setApp = (app: AppContext): AppContext => setContext(KEY, app);
export const getApp = (): AppContext => getContext<AppContext>(KEY);
