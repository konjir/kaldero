import '@konjir/kaldero-ui/app.css';
import { createClient } from '@konjir/client-api';
import type { Api } from '@konjir/kaldero-core';
import { appInfo } from '@konjir/kaldero-core/app-info';
import { routes } from '@konjir/kaldero-ui';
import { App, applyTheme } from '@konjir/ui';
import { mount } from 'svelte';
import { startApp } from './compose.ts';
import { shareAcrossTabs } from './tabs.ts';

applyTheme();
mount(App, { target: document.querySelector('#app')!, props: { api: createClient<Api>(shareAcrossTabs(startApp)), appName: appInfo.name, routes } });
