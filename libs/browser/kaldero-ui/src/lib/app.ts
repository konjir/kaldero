import type { Api } from '@konjir/kaldero-core';
import { getApp as getShellApp, type AppContext } from '@konjir/ui';

/** What every screen of this app can reach: its whole API, and the app's name. */
export const getApp = (): AppContext<Api> => getShellApp<Api>();
