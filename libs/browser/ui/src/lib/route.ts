import type { Component } from 'svelte';

/** One screen of an app, and its place in the navigation. An app passes its list of these to the shell. */
export interface Route {
  /** As it appears after "#" in the URL. */
  readonly path: string;
  /** Its name in the navigation. */
  readonly label: string;
  readonly icon: Component;
  readonly screen: Component;
}
