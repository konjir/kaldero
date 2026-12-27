import '@starter/ui/app.css';
import { appInfo } from '@starter/core/app-info';
import { App, applyTheme } from '@starter/ui';
import { mount } from 'svelte';
import { startApi } from './compose.ts';
import { shareAcrossTabs } from './tabs.ts';

applyTheme();
mount(App, { target: document.querySelector('#app')!, props: { api: shareAcrossTabs(startApi), appName: appInfo.name } });
