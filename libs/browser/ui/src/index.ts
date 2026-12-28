// The shell every app's screens are shown in, the theme and the shared components.
export { default as App } from './lib/App.svelte';
export { getApp, type AppContext, type ShellApi } from './lib/app-context.ts';
export { data, dataChanged } from './lib/data.svelte.ts';
export { default as Heading } from './lib/Heading.svelte';
export { browserHost, type Host } from './lib/host.ts';
export { explain, report } from './lib/problems.svelte.ts';
export type { Route } from './lib/route.ts';
export { default as Settings } from './lib/screens/Settings.svelte';
export { applyTheme } from './lib/theme.ts';
