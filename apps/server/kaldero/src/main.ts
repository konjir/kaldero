import { serve } from '@hono/node-server';
import { logEvent, readConfig } from '@konjir/core';
import { startApp } from './compose.ts';
import { configSchema } from './config.ts';

const config = readConfig(configSchema, process.env);
const server = serve({ fetch: startApp(config), port: config.PORT, hostname: config.HOST }, ({ port }) => logEvent('listening', { port }));

// What runs a server stops it with a signal. Calls that are being answered are finished first.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    logEvent('stopping', { signal });
    server.close();
  });
}
