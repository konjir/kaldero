import { ApiError, compose, createClient, overHttp, sendOver, type Handle } from '@konjir/client-api';
import { anyone, bytes, defineModule, method, nobody, PortError, type ApiOf, type SignIn } from '@konjir/core';
import { describe, expect, it } from 'bun:test';
import { z } from 'zod';
import { httpHost, RPC_PATH } from '../src/index.ts';

const modules = {
  notes: defineModule({
    count: method({ description: 'Counts.', input: z.strictObject({}), access: anyone, run: async (_needs: object) => 3 }),
    mine: method({ description: 'Says whose they are.', input: z.strictObject({}), run: async (_needs: object, _input, caller) => ({ owner: caller.id, role: caller.claims['role'] ?? null }) }),
    reverse: method({ description: 'Reverses bytes.', input: z.strictObject({ file: bytes }), run: async (_needs: object, { file }) => ({ file: file.toReversed() }) }),
    forget: method({ description: 'Gives nothing.', input: z.strictObject({}), run: async (_needs: object): Promise<void> => undefined }),
    fail: method({
      description: 'Fails.',
      input: z.strictObject({}),
      run: async (_needs: object): Promise<never> => {
        throw new PortError('constraint', 'Somebody else changed it.');
      },
    }),
  }),
};
type Api = ApiOf<typeof modules>;

let asked = 0;
const signIn: SignIn = {
  async callerOf(token) {
    asked += 1;
    if (token === 'down') throw new PortError('unavailable', 'Sign-in can’t be checked right now.');
    return token === 'ada-token' ? { id: 'ada', claims: { role: 'admin' } } : nobody;
  },
};
const handle: Handle = compose(modules, {});
const host = httpHost({ handle, signIn, origins: ['https://app.example'], maxBytes: 2000 });
const url = `http://server.example${RPC_PATH}`;
const ask = (address: string, request: RequestInit): Promise<Response> => Promise.resolve(host.request(address, request));
const clientOf = (token: string | null): Api => createClient<Api>(sendOver(overHttp(url, { token: () => token, fetch: ask })));
const post = (body: string, headers: Record<string, string> = {}): Promise<Response> => ask(url, { method: 'POST', headers, body });
const failureOf = async (call: Promise<unknown>): Promise<unknown> => call.then(() => null, (error: unknown) => (error instanceof ApiError ? { name: error.name, code: error.code, message: error.message } : error));

describe('an app’s modules over HTTP', () => {
  it('runs a call from the typed client, as who the token says', async () => {
    expect(await clientOf(null).notes.count()).toBe(3);
    expect(await clientOf('ada-token').notes.mine()).toEqual({ owner: 'ada', role: 'admin' });
  });

  it('carries bytes both ways, and an answer that is nothing', async () => {
    const reply = await clientOf('ada-token').notes.reverse({ file: Uint8Array.of(1, 2, 255) });
    expect(reply.file).toEqual(Uint8Array.of(255, 2, 1));
    expect(await clientOf('ada-token').notes.forget()).toBe(undefined);
  });

  it('tells a caller who is not signed in, or whose token is not accepted, to sign in', async () => {
    for (const token of [null, 'made-up']) expect(await failureOf(clientOf(token).notes.mine())).toEqual({ name: 'ApiError', code: 'not-signed-in', message: 'Sign in to do this.' });
  });

  it('gives a failure its name, code and message, and refuses what is not a method or not its input', async () => {
    const api = clientOf('ada-token');
    expect(await failureOf(api.notes.fail())).toEqual({ name: 'PortError', code: 'constraint', message: 'Somebody else changed it.' });
    expect(await failureOf((api.notes as unknown as { drop(): Promise<unknown> }).drop())).toMatchObject({ code: 'unknown-method' });
    expect(await failureOf(api.notes.reverse({ file: 'text' as unknown as Uint8Array }))).toMatchObject({ code: 'invalid-input', message: 'The input of notes.reverse is not valid: file.' });
  });

  it('lets nobody in when sign-in can’t be checked', async () => {
    expect(await failureOf(clientOf('down').notes.mine())).toEqual({ name: 'PortError', code: 'unavailable', message: 'Sign-in can’t be checked right now.' });
    expect(await failureOf(clientOf('down').notes.count())).toMatchObject({ code: 'unavailable' });
  });

  it('answers a JSON-RPC request that anything wrote, with the status that says it was taken', async () => {
    const answered = await post('{"jsonrpc":"2.0","id":"a","method":"notes.count"}');
    expect([answered.status, answered.headers.get('content-type'), await answered.json()]).toEqual([200, 'application/json', { jsonrpc: '2.0', id: 'a', result: 3 }]);
    const failed = await post('{"jsonrpc":"2.0","id":7,"method":"notes.mine"}', { authorization: 'Bearer made-up' });
    expect([failed.status, await failed.json()]).toEqual([200, { jsonrpc: '2.0', id: 7, error: { code: -32000, message: 'Sign in to do this.', data: { name: 'ApiError', code: 'not-signed-in' } } }]);
    const signedIn = await post('{"jsonrpc":"2.0","id":8,"method":"notes.mine"}', { authorization: 'bearer ada-token' });
    expect(await signedIn.json()).toEqual({ jsonrpc: '2.0', id: 8, result: { owner: 'ada', role: 'admin' } });
  });

  it('runs a notification and answers nothing', async () => {
    const before = asked;
    const answered = await post('{"jsonrpc":"2.0","method":"notes.count"}');
    expect([answered.status, await answered.text(), asked - before]).toEqual([204, '', 1]);
  });

  it('refuses what is not JSON, not a request, or too large, and asks sign-in about none of them', async () => {
    const before = asked;
    const notJson = await post('not json');
    expect([notJson.status, await notJson.json()]).toEqual([400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'The request is not JSON.' } }]);
    for (const body of ['[]', '"text"', '{"method":"notes.count"}', '[{"jsonrpc":"2.0","id":1,"method":"notes.count"}]']) expect(await (await post(body)).json()).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'This is not a JSON-RPC 2.0 request.' } });
    const large = await post(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'notes.count', params: { padding: 'x'.repeat(3000) } }));
    expect([large.status, await large.json()]).toEqual([413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'The request is too large.' } }]);
    expect(asked).toBe(before);
  });

  it('takes calls only by POST to its one address, and says it is up', async () => {
    expect((await host.request(url)).status).toBe(404);
    expect((await host.request('http://server.example/notes/count', { method: 'POST' })).status).toBe(404);
    const health = await host.request('http://server.example/health');
    expect([health.status, await health.json()]).toEqual([200, { ok: true }]);
  });

  it('lets a browser call from the pages it was told of, and from no other', async () => {
    const preflight = (origin: string): Promise<Response> => Promise.resolve(host.request(url, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } }));
    const allowed = await preflight('https://app.example');
    expect([allowed.status, allowed.headers.get('access-control-allow-origin'), allowed.headers.get('access-control-allow-headers')]).toEqual([204, 'https://app.example', 'authorization,content-type']);
    expect((await preflight('https://elsewhere.example')).headers.get('access-control-allow-origin')).toBe(null);
    const none = httpHost({ handle, signIn });
    const refused = await none.request(url, { method: 'OPTIONS', headers: { origin: 'https://app.example', 'access-control-request-method': 'POST' } });
    expect(refused.headers.get('access-control-allow-origin')).toBe(null);
  });
});

describe('the client, when the server is not there', () => {
  it('says the server can’t be reached, or could not answer', async () => {
    const offline = createClient<Api>(sendOver(overHttp(url, { fetch: () => Promise.reject(new TypeError('fetch failed')) })));
    expect(await failureOf(offline.notes.count())).toEqual({ name: 'PortError', code: 'unavailable', message: 'The server can’t be reached. Try again.' });
    const proxy = createClient<Api>(sendOver(overHttp(url, { fetch: () => Promise.resolve(new Response('<html>Bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } })) })));
    expect(await failureOf(proxy.notes.count())).toEqual({ name: 'PortError', code: 'unavailable', message: 'The server could not answer (HTTP 502).' });
  });
});
