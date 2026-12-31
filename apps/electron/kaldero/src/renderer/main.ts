import '@konjir/kaldero-ui/app.css';
import { createClient, sendOver } from '@konjir/client-api';
import type { Api } from '@konjir/kaldero-core';
import { appInfo } from '@konjir/kaldero-core/app-info';
import { routes } from '@konjir/kaldero-ui';
import { App, applyTheme } from '@konjir/ui';
import { mount } from 'svelte';

applyTheme();
// The same UI as on the web. Here its API calls go to the main process.
mount(App, { target: document.querySelector('#app')!, props: { api: createClient<Api>(sendOver(window.bridge.call)), appName: appInfo.name, routes } });
