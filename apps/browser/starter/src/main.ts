import '@konjir/starter-ui/app.css';
import { createClient } from '@konjir/client-api';
import type { Api } from '@konjir/starter-core';
import { appInfo } from '@konjir/starter-core/app-info';
import { routes } from '@konjir/starter-ui';
import { App, applyTheme } from '@konjir/ui';
import { mount } from 'svelte';
import { startApp } from './compose.ts';
import { shareAcrossTabs } from './tabs.ts';

applyTheme();
mount(App, { target: document.querySelector('#app')!, props: { api: createClient<Api>(shareAcrossTabs(startApp)), appName: appInfo.name, routes } });
