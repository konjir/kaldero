import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import type { Plugin, PluginOption, UserConfig } from 'vite';

/**
 * The Content Security Policy of every shell: everything comes from the app's own files.
 * WebAssembly may be compiled, for SQLite. `connect` adds origins the app may fetch from.
 * `source` is how the policy names the app's own files: `'self'` wherever the page and its
 * files share an origin.
 */
export function contentSecurityPolicy(connect: readonly string[] = [], source = "'self'"): string {
  return [
    `default-src ${source}`,
    `script-src ${source} 'wasm-unsafe-eval'`,
    `style-src ${source}`,
    `img-src ${source} data: blob:`,
    `font-src ${source}`,
    `connect-src ${[source, ...connect].join(' ')}`,
    `worker-src ${source}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** Puts the policy in the built page. The dev server is left without one, because it injects styles and scripts of its own. */
function cspPlugin(policy: string): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' }],
  };
}

/** Gives the page its title before any script runs. */
function titlePlugin(title: string): Plugin {
  return { name: 'page-title', transformIndexHtml: () => [{ tag: 'title', children: title, injectTo: 'head' }] };
}

/**
 * What a shell's Vite config needs to show this package's UI: Svelte, Tailwind, the `$ui`
 * alias that the shadcn-svelte components import through, the page title and the Content
 * Security Policy.
 */
export function uiPreset(options: { title: string; connect?: readonly string[]; source?: string }): { plugins: PluginOption[]; resolve: NonNullable<UserConfig['resolve']> } {
  return {
    plugins: [svelte(), tailwindcss(), titlePlugin(options.title), cspPlugin(contentSecurityPolicy(options.connect, options.source))],
    resolve: { alias: { $ui: fileURLToPath(new URL('./src/lib', import.meta.url)) } },
  };
}
