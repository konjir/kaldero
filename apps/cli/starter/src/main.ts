#!/usr/bin/env node
import { appDataFolder, socketSharing } from '@konjir/adapters-node';
import { runCli } from '@konjir/cli';
import { methodsOf, share, type Started } from '@konjir/client-api';
import { deviceOwner } from '@konjir/core';
import { deviceModules } from '@konjir/starter-core';
import { appInfo } from '@konjir/starter-core/app-info';
import { join } from 'node:path';
import { command, DATA_VARIABLE } from './command.ts';
import { startApp } from './compose.ts';

// The same data as every other shell of the app on this machine: whichever of them started
// first holds it, and the others ask that one.
const folder = process.env[DATA_VARIABLE] ?? join(appDataFolder(appInfo.id), 'data');

/** Started by the first call, so that asking for help opens nothing. */
let running: Started | undefined;

try {
  process.exitCode = await runCli({
    name: command,
    description: `${appInfo.name}: ${appInfo.description}`,
    methods: methodsOf(deviceModules),
    // Whoever types a command here is the person whose device this is.
    call(method, input) {
      running ??= share(() => startApp(folder), socketSharing(folder));
      return running.handle(method, input, deviceOwner);
    },
    argv: process.argv.slice(2),
    stdout: process.stdout,
    stderr: process.stderr,
  });
} finally {
  await running?.close();
}
