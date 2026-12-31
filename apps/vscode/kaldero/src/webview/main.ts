import '@konjir/kaldero-ui/app.css';
import { ApiError, connect, createClient } from '@konjir/client-api';
import type { Api } from '@konjir/kaldero-core';
import { appInfo } from '@konjir/kaldero-core/app-info';
import { routes } from '@konjir/kaldero-ui';
import { App, applyTheme } from '@konjir/ui';
import { mount } from 'svelte';
import { HOST_SAVE_FILE, isPacked, pack, unpack } from '../bridge.ts';
import { editorHost } from './host.ts';

/** VS Code gives a web view's page this function, once, and through it the page posts to the extension. */
declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const editor = acquireVsCodeApi();

/** Carries calls to the extension and brings back its replies. */
const { send } = connect({
  post: (message) => editor.postMessage(pack(message)),
  receive(listener) {
    const heard = (event: MessageEvent<unknown>): void => {
      if (isPacked(event.data)) listener(unpack(event.data));
    };
    addEventListener('message', heard);
    return () => removeEventListener('message', heard);
  },
});

const host = editorHost(async (file) => {
  const reply = await send(HOST_SAVE_FILE, file);
  if (reply.ok) return reply.value;
  throw new ApiError(reply.error);
});

applyTheme(host);
// The same UI as on the web. Here its calls go to the extension.
mount(App, { target: document.querySelector('#app')!, props: { api: createClient<Api>(send), appName: appInfo.name, routes, host } });
