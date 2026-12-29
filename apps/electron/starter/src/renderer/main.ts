import '@konjir/starter-ui/app.css';
import { createClient, sendOver } from '@konjir/client-api';
import type { Api } from '@konjir/starter-core';
import { appInfo } from '@konjir/starter-core/app-info';
import { routes } from '@konjir/starter-ui';
import { App, applyTheme } from '@konjir/ui';
import { mount } from 'svelte';

applyTheme();
// The same UI as on the web. Here its API calls go to the main process.
mount(App, { target: document.querySelector('#app')!, props: { api: createClient<Api>(sendOver(window.bridge.call)), appName: appInfo.name, routes } });
