import '@starter/starter-ui/app.css';
import { createPending } from '@starter/core';
import { ApiError, createClient, type Reply } from '@starter/starter-client-api';
import { appInfo } from '@starter/starter-core/app-info';
import { routes } from '@starter/starter-ui';
import { App, applyTheme } from '@starter/ui';
import { mount } from 'svelte';
import { isAnswered, pack, unpack, type Asked } from '../bridge.ts';
import { editorHost } from './host.ts';

/** VS Code gives a web view's page this function, once, and through it the page posts to the extension. */
declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const editor = acquireVsCodeApi();
const pending = createPending();

addEventListener('message', (event: MessageEvent<unknown>) => {
  if (isAnswered(event.data)) pending.answer(event.data.id, unpack(event.data));
});

/** Posts what is asked to the extension, and resolves with its reply. */
const ask = (to: Asked['to'], value: unknown): Promise<Reply> => pending.ask((id) => editor.postMessage({ id, to, ...pack(value) } satisfies Asked)) as Promise<Reply>;

const host = editorHost(async (asked) => {
  const reply = await ask('host', asked);
  if (reply.ok) return reply.value;
  throw new ApiError(reply.error);
});

applyTheme(host);
// The same UI as on the web. Here its API calls go to the extension.
mount(App, { target: document.querySelector('#app')!, props: { api: createClient((method, args) => ask('api', { method, args })), appName: appInfo.name, routes, host } });
