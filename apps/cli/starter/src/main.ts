#!/usr/bin/env node
import { appDataFolder, socketSharing } from '@starter/adapters-node';
import { runCli } from '@starter/cli';
import { createHandler, methods, share, type ClientApi, type Reply, type Started } from '@starter/starter-client-api';
import { appInfo } from '@starter/starter-core/app-info';
import { join } from 'node:path';
import { command, DATA_VARIABLE } from './command.ts';
import { startApi } from './compose.ts';

// The same data as every other shell of the app on this machine: whichever of them started
// first holds it, and the others ask that one.
const folder = process.env[DATA_VARIABLE] ?? join(appDataFolder(appInfo.id), 'data');

/** Started by the first call, so that asking for help opens nothing. */
let running: Started<ClientApi> | undefined;
const call = (method: string, args: unknown[]): Promise<Reply> => {
  running ??= share(() => startApi(folder), socketSharing(folder));
  return createHandler(running.api)(method, args);
};

try {
  process.exitCode = await runCli({ name: command, description: `${appInfo.name}: ${appInfo.description}`, methods, call, argv: process.argv.slice(2), stdout: process.stdout, stderr: process.stderr });
} finally {
  await running?.close();
}
