import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { socketSharing } from '@konjir/adapters-node';
import { share } from '@konjir/client-api';
import { deviceOwner } from '@konjir/core';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import { startApp } from '../src/compose.ts';
import { DATA_VARIABLE } from '../src/data.ts';

const built = fileURLToPath(new URL('../dist/mcp.mjs', import.meta.url));
const folders: string[] = [];
const clients: Client[] = [];
afterAll(async () => {
  await Promise.all(clients.map((client) => client.close()));
  await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
});

/** A data folder that belongs to one test. */
async function dataFolder(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mcp-'));
  folders.push(root);
  return join(root, 'data');
}

/** The home that goes with a data folder. The tests never read the home of whoever runs them. */
const homeOf = (folder: string): string => join(dirname(folder), 'home');

/** An agent's host: it starts the built server on a data folder and talks to it as any host would. */
async function agent(folder: string): Promise<Client> {
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  clients.push(client);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [built], env: { PATH: process.env['PATH'] ?? '', SHLVL: '1', HOME: homeOf(folder), [DATA_VARIABLE]: folder } }));
  return client;
}

async function call(client: Client, name: string, input: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: input });
  const [first] = result.content;
  return { text: first?.type === 'text' ? first.text : '', isError: result.isError === true };
}

it('has a tool for every method an agent may call, and opens nothing to list them', async () => {
  const folder = await dataFolder();
  const client = await agent(folder);
  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(['storage-status', 'storage-persist', 'storage-export-data', 'storage-import-data', 'sessions-list', 'sessions-start', 'sessions-hand-off', 'setup-status']));
  // Starting an agent with no limits, and changing the setup of every harness, are the person's to do.
  for (const name of ['sessions-start-as', 'sessions-send-as', 'sessions-hand-off-as', 'setup-save', 'setup-apply', 'setup-keep', 'setup-replace', 'setup-remove']) expect(tools.map((tool) => tool.name)).not.toContain(name);
  expect(tools.every((tool) => typeof tool.description === 'string' && tool.description.length > 0)).toBe(true);
  expect(client.getInstructions()).toContain('on this machine');
  await expect(access(folder)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('runs a call on the device’s data, and carries bytes out and in again as base64', async () => {
  const client = await agent(await dataFolder());
  const status = JSON.parse((await call(client, 'storage-status')).text) as { spaceId: string; writable: boolean };
  expect(status.writable).toBe(true);
  const exported = JSON.parse((await call(client, 'storage-export-data')).text) as { '~': string; base64: string };
  expect(Buffer.from(exported.base64, 'base64').subarray(0, 20).toString()).toBe('local-first-export 1');
  expect(await call(client, 'storage-import-data', { file: exported.base64 })).toEqual({ text: '{"changes":0,"blobs":0,"held":0,"switchedSpace":false}', isError: false });
  expect(await call(client, 'storage-import-data', { file: 'AQID' })).toEqual({ text: 'This is not an export file, or it is damaged. (unsupported-format)', isError: true });
});

it('shows an agent the sessions that were started in a terminal', async () => {
  const folder = await dataFolder();
  const sessions = join(homeOf(folder), '.claude/projects/p');
  await mkdir(sessions, { recursive: true });
  await writeFile(join(sessions, 'one.jsonl'), '{"type":"user","cwd":"/work","message":{"content":"Say hello"}}\n');
  const { text } = await call(await agent(folder), 'sessions-list');
  expect(JSON.parse(text)).toMatchObject({ sessions: [{ harness: 'claude-code', id: 'one', title: 'Say hello', folder: '/work' }], problems: [] });
});

it('uses the data through another shell of the app that is running, and opens nothing itself', async () => {
  const folder = await dataFolder();
  // This test's own process stands in for the desktop app: it started first, so it holds the data.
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
    const theirs = JSON.parse((await call(await agent(folder), 'storage-status')).text) as { spaceId: string; deviceId: string };
    expect(mine).toMatchObject({ ok: true, value: { spaceId: theirs.spaceId, deviceId: theirs.deviceId } });
    expect(served).toBe(1);
  } finally {
    await desktop.close();
  }
});

it('lets go of the data when the agent’s host ends it, so that another shell can hold it', async () => {
  const folder = await dataFolder();
  const client = await agent(folder);
  await call(client, 'storage-status');
  await client.close();
  // The next copy to join is told to hold: nobody else does any more.
  const next = socketSharing(folder);
  let holds = false;
  await next.join(() => {
    holds = true;
    return () => Promise.resolve(null);
  });
  expect(holds).toBe(true);
  await next.leave();
});
