import { socketSharing } from '@konjir/adapters-node';
import { share } from '@konjir/client-api';
import { deviceOwner } from '@konjir/core';
import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, expect, it } from 'vitest';
import { command, DATA_VARIABLE } from '../src/command.ts';
import { startApp } from '../src/compose.ts';

const built = fileURLToPath(new URL('../dist/cli.mjs', import.meta.url));
const folders: string[] = [];
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));

/** A data folder that belongs to one test, and the built command run on it as a person would. */
async function device() {
  const root = await mkdtemp(join(tmpdir(), 'cli-'));
  folders.push(root);
  const folder = join(root, 'data');
  const run = async (...argv: string[]): Promise<string> => (await promisify(execFile)(process.execPath, [built, ...argv], { env: { ...process.env, [DATA_VARIABLE]: folder } })).stdout;
  return { root, folder, run };
}

it('lists a command for every method of the API, and opens nothing to do so', async () => {
  const { folder, run } = await device();
  const help = await run('help');
  for (const each of ['storage status', 'storage persist', 'storage export-data', 'storage import-data']) expect(help).toContain(`${command} ${each}`);
  await expect(access(folder)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('creates a space on first use and finds it again on the next run', async () => {
  const { run } = await device();
  const first = JSON.parse(await run('storage', 'status')) as { spaceId: string; deviceId: string; persistent: boolean; writable: boolean };
  expect(first.spaceId.length > 0 && first.spaceId !== first.deviceId).toBe(true);
  expect([first.persistent, first.writable]).toEqual([true, true]);
  const second = JSON.parse(await run('storage', 'status')) as typeof first;
  expect([second.spaceId, second.deviceId]).toEqual([first.spaceId, first.deviceId]);
});

it('exports everything to a file, and imports it again', async () => {
  const { root, run } = await device();
  const { spaceId } = JSON.parse(await run('storage', 'status')) as { spaceId: string };
  const file = join(root, 'backup.export');
  expect(await run('storage', 'export-data', '--out', file)).toBe('');
  const bytes = await readFile(file);
  expect(bytes.subarray(0, 20).toString()).toBe('local-first-export 1');
  expect(bytes.includes(`${spaceId}/space.json`)).toBe(true);
  expect(JSON.parse(await run('storage', 'import-data', '--file', `@${file}`))).toEqual({ changes: 0, blobs: 0, held: 0, switchedSpace: false });
});

it('says so and fails when a file is not an export', async () => {
  const { folder, run } = await device();
  await run('storage', 'status');
  // The first run made the lock file, which is no export.
  const failed = await run('storage', 'import-data', '--file', `@${join(folder, 'holder.lock')}`).catch((error: { code: number; stderr: string; stdout: string }) => error);
  expect(failed).toMatchObject({ code: 1, stdout: '', stderr: 'This is not an export file, or it is damaged.\n' });
});

it('uses the data through another shell of the app that is running, and opens nothing itself', async () => {
  const { folder, run } = await device();
  // This test's own process stands in for the desktop app, holding the data.
  let served = 0;
  const desktop = share(async () => {
    const { handle, close } = await startApp(folder);
    return {
      handle(method, input, caller) {
        served += 1;
        return handle(method, input, caller);
      },
      close,
    };
  }, socketSharing(folder));
  try {
    const mine = await desktop.handle('storage.status', {}, deviceOwner);
    served = 0;
    const theirs = JSON.parse(await run('storage', 'status')) as { spaceId: string; deviceId: string };
    expect(mine).toMatchObject({ ok: true, value: { spaceId: theirs.spaceId, deviceId: theirs.deviceId } });
    expect(served).toBe(1);
  } finally {
    await desktop.close();
  }
});
