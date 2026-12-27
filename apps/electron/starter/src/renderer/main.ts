import '@starter/starter-ui/app.css';
import { createClient } from '@starter/starter-client-api';
import { appInfo } from '@starter/starter-core/app-info';
import { routes } from '@starter/starter-ui';
import { App, applyTheme } from '@starter/ui';
import { mount } from 'svelte';

applyTheme();
// The same UI as on the web. Here its API calls go to the main process.
mount(App, { target: document.querySelector('#app')!, props: { api: createClient(window.bridge.call), appName: appInfo.name, routes } });
