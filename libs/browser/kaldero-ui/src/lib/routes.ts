import LayersIcon from '@lucide/svelte/icons/layers';
import MessagesSquareIcon from '@lucide/svelte/icons/messages-square';
import SettingsIcon from '@lucide/svelte/icons/settings';
import { Settings, type Route } from '@konjir/ui';
import Sessions from './screens/Sessions.svelte';
import Setup from './screens/Setup.svelte';

/** Every screen, in the order of the navigation. The `feature` generator adds to this list. */
export const routes: readonly Route[] = [
  { path: '/', label: 'Sessions', icon: MessagesSquareIcon, screen: Sessions },
  { path: '/setup', label: 'Setup', icon: LayersIcon, screen: Setup },
  { path: '/settings', label: 'Settings', icon: SettingsIcon, screen: Settings },
];
