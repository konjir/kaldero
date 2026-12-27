import '@starter/starter-ui/app.css';
import { appInfo } from '@starter/starter-core/app-info';
import { routes } from '@starter/starter-ui';
import { App, applyTheme } from '@starter/ui';
import { mount } from 'svelte';
import { startApi } from './compose.ts';
import { shareAcrossTabs } from './tabs.ts';

applyTheme();
mount(App, { target: document.querySelector('#app')!, props: { api: shareAcrossTabs(startApi), appName: appInfo.name, routes } });
