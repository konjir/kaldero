import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { serverRemoteStore } from '@konjir/adapters-standard';
import { ApiError, createClient, overHttp, sendOver } from '@konjir/client-api';
import { remoteStoreContract } from '@konjir/contracts';
import type { ServerApi } from '@konjir/starter-core';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const built = fileURLToPath(new URL('../dist/server.mjs', import.meta.url));
const ISSUER = 'https://issuer.example';
const AUDIENCE = 'https://api.example';

/** Stands in for the identity provider: it publishes its public keys, and the test signs tokens with the private one. */
const { publicKey, privateKey } = await generateKeyPair('ES256');
let issuer: Server;
let server: ChildProcess;
let address = '';
let dataFolder = '';
let people = 0;
const logged: Record<string, unknown>[] = [];

const tokenFor = (subject: string, audience = AUDIENCE): Promise<string> => new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: 'one' }).setIssuer(ISSUER).setAudience(audience).setSubject(subject).setExpirationTime('1 minute').sign(privateKey);
const clientOf = (token: string | null): ServerApi => createClient<ServerApi>(sendOver(overHttp(`${address}/rpc`, { token: () => token })));

/** Starts the built server as whatever deploys it would, and resolves with its first line of output. */
function start(env: Record<string, string>): { process: ChildProcess; lines: AsyncIterator<string>; stderr: () => string; exited: Promise<number | null> } {
  const child = spawn(process.execPath, [built], { env: { PATH: process.env['PATH'] ?? '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (text: Buffer) => (stderr += text.toString()));
  return { process: child, lines: createInterface(child.stdout)[Symbol.asyncIterator](), stderr: () => stderr, exited: new Promise((resolve) => child.once('exit', resolve)) };
}

beforeAll(async () => {
  const keys = JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid: 'one', alg: 'ES256' }] });
  issuer = createServer((_request, response) => response.setHeader('content-type', 'application/json').end(keys));
  await new Promise<void>((resolve) => issuer.listen(0, '127.0.0.1', resolve));
  dataFolder = await mkdtemp(join(tmpdir(), 'server-'));
  const started = start({ PORT: '0', HOST: '127.0.0.1', DATA_FOLDER: dataFolder, AUTH_ISSUER: ISSUER, AUTH_AUDIENCE: AUDIENCE, AUTH_KEYS: `http://127.0.0.1:${(issuer.address() as AddressInfo).port}/keys.json`, ALLOWED_ORIGINS: 'https://app.example' });
  server = started.process;
  const first = JSON.parse((await started.lines.next()).value as string) as { event: string; port: number };
  expect(first.event).toBe('listening');
  address = `http://127.0.0.1:${first.port}`;
  void (async () => {
    for (let line = await started.lines.next(); line.done !== true; line = await started.lines.next()) logged.push(JSON.parse(line.value) as Record<string, unknown>);
  })();
});

afterAll(async () => {
  server.kill('SIGTERM');
  await new Promise((resolve) => issuer.close(resolve));
  await rm(dataFolder, { recursive: true, force: true });
});

/** The files on the server of someone who has just signed in for the first time, as their device reaches them. */
const remoteOfSomeoneNew = async (pageSize?: number) => serverRemoteStore(clientOf(await tokenFor(`person-${(people += 1)}`)).remote, pageSize === undefined ? {} : { pageSize });

it('says it is up', async () => {
  const health = await fetch(`${address}/health`);
  expect([health.status, await health.json()]).toEqual([200, { ok: true }]);
});

it('answers a caller as who their token says, checked against the issuer’s published keys', async () => {
  expect(await clientOf(null).session.whoAmI()).toEqual({ id: null });
  expect(await clientOf(await tokenFor('ada')).session.whoAmI()).toEqual({ id: 'ada' });
  expect(await clientOf(await tokenFor('grace')).session.whoAmI()).toEqual({ id: 'grace' });
});

it('takes a token that was not issued for it as nobody’s', async () => {
  expect(await clientOf(await tokenFor('ada', 'https://another-api.example')).session.whoAmI()).toEqual({ id: null });
  expect(await clientOf('made-up').session.whoAmI()).toEqual({ id: null });
});

it('refuses a method it does not have, and logs each call without who made it or what was sent', async () => {
  const before = logged.length;
  const refused = await (clientOf(await tokenFor('ada')).session as unknown as { drop(input: unknown): Promise<unknown> }).drop({ secret: 'typed by a person' }).catch((error: unknown) => error);
  expect(refused instanceof ApiError && refused.code).toBe('unknown-method');
  await clientOf(await tokenFor('ada')).session.whoAmI();
  await expect.poll(() => logged.length).toBe(before + 2);
  expect(logged.slice(before).map(({ ms, ...facts }) => [facts, typeof ms])).toEqual([
    [{ event: 'call', method: null, ok: false, code: 'unknown-method' }, 'number'],
    [{ event: 'call', method: 'session.whoAmI', ok: true, code: null }, 'number'],
  ]);
});

it('gives an agent the same methods as tools, as who its token says', async () => {
  const agent = new Client({ name: 'test-agent', version: '1.0.0' });
  await agent.connect(new StreamableHTTPClientTransport(new URL(`${address}/mcp`), { requestInit: { headers: { authorization: `Bearer ${await tokenFor('ada')}` } } }));
  // The files devices sync through are not an agent's to touch.
  expect((await agent.listTools()).tools.map((tool) => tool.name)).toEqual(['session-who-am-i']);
  expect((await agent.callTool({ name: 'session-who-am-i', arguments: {} })).content).toEqual([{ type: 'text', text: '{"id":"ada"}' }]);
  await agent.close();
});

// A device syncs through the server as through any remote: the contract every remote passes, over HTTP.
remoteStoreContract(() => remoteOfSomeoneNew(), { describe, it, expect });

it('keeps each person’s files apart, and lists a long folder a page at a time', async () => {
  const [mine, theirs] = [await remoteOfSomeoneNew(2), await remoteOfSomeoneNew()];
  const paths = ['space/a', 'space/b', 'space/c', 'space/d', 'space/e'];
  for (const path of paths) await mine.createIfAbsent(path, Uint8Array.of(1));
  const listed: string[] = [];
  for await (const { key } of mine.list('space/')) listed.push(key);
  expect(listed).toEqual(paths);
  expect(await theirs.get('space/a')).toBe(null);
  expect(await theirs.createIfAbsent('space/a', Uint8Array.of(2))).toBe('created');
  expect(Array.from((await mine.get('space/a')) ?? [])).toEqual([1]);
});

it('gives nobody’s files to a caller who has not signed in', async () => {
  const refused = await clientOf(null).remote.list({ prefix: '' }).catch((error: unknown) => error);
  expect(refused instanceof ApiError && refused.code).toBe('not-signed-in');
});

it('lets a browser call from the pages it was told of', async () => {
  const preflight = await fetch(`${address}/rpc`, { method: 'OPTIONS', headers: { origin: 'https://app.example', 'access-control-request-method': 'POST' } });
  expect(preflight.headers.get('access-control-allow-origin')).toBe('https://app.example');
});

it('does not start without its settings, and names the ones at fault but never a value', async () => {
  const { exited, stderr } = start({ PORT: 'eighty', DATA_FOLDER: dataFolder, AUTH_AUDIENCE: AUDIENCE, AUTH_KEYS: 'not-an-address-and-a-secret' });
  expect(await exited).toBe(1);
  expect(stderr()).toContain('These settings are missing or not valid: PORT (not valid), AUTH_ISSUER (missing), AUTH_KEYS (not valid).');
  expect(stderr()).not.toContain('secret');
});

it('stops when it is told to', async () => {
  const started = start({ PORT: '0', HOST: '127.0.0.1', DATA_FOLDER: dataFolder, AUTH_ISSUER: ISSUER, AUTH_AUDIENCE: AUDIENCE, AUTH_KEYS: 'http://127.0.0.1:9/keys.json' });
  await started.lines.next();
  started.process.kill('SIGTERM');
  expect(await started.exited).toBe(0);
});
