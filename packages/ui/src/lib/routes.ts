import HouseIcon from '@lucide/svelte/icons/house';
import SettingsIcon from '@lucide/svelte/icons/settings';
import type { Component } from 'svelte';
import Home from './screens/Home.svelte';
import Settings from './screens/Settings.svelte';

export interface Route {
  /** As it appears after "#" in the URL. */
  readonly path: string;
  /** Its name in the navigation. */
  readonly label: string;
  readonly icon: Component;
  readonly screen: Component;
}

/** Every screen, in the order of the navigation. The `feature` generator adds to this list. */
export const routes: readonly Route[] = [
  { path: '/', label: 'Home', icon: HouseIcon, screen: Home },
  { path: '/settings', label: 'Settings', icon: SettingsIcon, screen: Settings },
];
