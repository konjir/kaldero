import { remote, session, storage, type ApiOf } from '@konjir/core';
import { sessions } from '../features/sessions/sessions-module.ts';
import { setup } from '../features/setup-item/setup-module.ts';

/**
 * The app's modules that keep their data on the device, each under the name it is called by.
 * A shell hosts them with `compose(deviceModules, device)`. The `feature` generator adds to this.
 */
export const deviceModules = {
  storage,
  sessions,
  setup,
};

/**
 * What the UI calls: `api.storage.status()`. Every method takes and gives plain data, so that a
 * call can cross a process boundary. This is a type only: the UI's bundle holds no module.
 */
export type Api = ApiOf<typeof deviceModules>;

/**
 * The app's modules that run on its server, for whoever is signed in there. The server shell
 * hosts them with `compose(serverModules, …)` and `httpHost`.
 */
export const serverModules = {
  session,
  remote,
};

/** What a front end calls on the server: `createClient<ServerApi>(sendOver(overHttp(url)))`. */
export type ServerApi = ApiOf<typeof serverModules>;
