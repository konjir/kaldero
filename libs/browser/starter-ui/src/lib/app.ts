import type { ClientApi } from '@starter/starter-client-api';
import { getApp as getShellApp, type AppContext } from '@starter/ui';

/** What every screen of this app can reach: its whole API, and the app's name. */
export const getApp = (): AppContext<ClientApi> => getShellApp<ClientApi>();
