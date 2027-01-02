#!/usr/bin/env node
import { appDataFolder, socketSharing } from '@konjir/adapters-node';
import { methodsOf, share, type Started } from '@konjir/client-api';
import { mcpOverStdio } from '@konjir/mcp';
import { deviceModules, ownersAgent } from '@konjir/kaldero-core';
import { appInfo } from '@konjir/kaldero-core/app-info';
import { join } from 'node:path';
import manifest from '../package.json' with { type: 'json' };
import { startApp } from './compose.ts';
import { DATA_VARIABLE } from './data.ts';

// The same data as every other shell of the app on this machine: whichever of them started
// first holds it, and the others ask that one.
const folder = process.env[DATA_VARIABLE] ?? join(appDataFolder(appInfo.id), 'data');

/** Started by the first call, so that listing the tools opens nothing. */
let running: Started | undefined;

const serving = mcpOverStdio({
  name: appInfo.id,
  version: manifest.version,
  instructions: `${appInfo.name}: ${appInfo.description} These tools read and change this person's own data in it, on this machine.`,
  methods: methodsOf(deviceModules),
  handle(method, input, caller) {
    running ??= share(() => startApp(folder), socketSharing(folder));
    return running.handle(method, input, caller);
  },
  // The agent was started by the person whose device this is, and acts for them. It isn't offered
  // what only the person may do.
  caller: ownersAgent,
});

/** The agent's host ends the server by closing its input, or with a signal. Either way the data is let go of. */
async function stop(): Promise<void> {
  await serving.close();
  await running?.close();
  process.exitCode = 0;
}
process.stdin.once('close', () => void stop());
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void stop());
