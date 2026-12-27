import HouseIcon from '@lucide/svelte/icons/house';
import SettingsIcon from '@lucide/svelte/icons/settings';
import { Settings, type Route } from '@starter/ui';
import Home from './screens/Home.svelte';

/** Every screen, in the order of the navigation. The `feature` generator adds to this list. */
export const routes: readonly Route[] = [
  { path: '/', label: 'Home', icon: HouseIcon, screen: Home },
  { path: '/settings', label: 'Settings', icon: SettingsIcon, screen: Settings },
];
