import { PortError } from '@konjir/core';
import { describe, expect, it } from 'bun:test';
import { answer, connect, refused, sendOver, type Channel, type Reply, type RpcResponse, type Serve } from '../src/index.ts';

/** Serves three methods, as the handler `compose` makes would. */
const serve: Serve = async (method, input): Promise<Reply> => {
  if (method === 'echo') return { ok: true, value: input };
  if (method === 'nothing') return { ok: true, value: undefined };
  if (method === 'fail') return { ok: false, error: { name: 'PortError', code: 'unavailable', message: 'The disk is not there.' } };
  if (method === 'picky') return refused('invalid-input', 'The input of picky is not valid: title.');
  return refused('unknown-method', 'There is no such method.');
};

const never: Serve = () => Promise.reject(new Error('nothing should run'));

/** Answers at once, except what is marked slow. */
const slow: Serve = async (method, input) => {
  if (input === 'slow') await new Promise((resolve) => setTimeout(resolve, 5));
  return serve(method, input);
};

/** Two ends that meet in memory. What is posted is copied on the way, as a real boundary does. */
function pair(): { near: Channel; far: Channel; posted: unknown[] } {
  const listeners = { near: new Set<(message: unknown) => void>(), far: new Set<(message: unknown) => void>() };
  const posted: unknown[] = [];
  const end = (mine: 'near' | 'far', theirs: 'near' | 'far'): Channel => ({
    post(message) {
      posted.push(message);
      const copy = structuredClone(message);
      queueMicrotask(() => {
        for (const listener of listeners[theirs]) listener(copy);
      });
    },
    receive(listener) {
      listeners[mine].add(listener);
      return () => listeners[mine].delete(listener);
    },
  });
  return { near: end('near', 'far'), far: end('far', 'near'), posted };
}

describe('JSON-RPC 2.0 messages', () => {
  it('answers a request with its result, under the request’s id', async () => {
    expect(await answer({ jsonrpc: '2.0', id: 7, method: 'echo', params: { a: 1 } }, serve)).toEqual({ jsonrpc: '2.0', id: 7, result: { a: 1 } });
    expect(await answer({ jsonrpc: '2.0', id: 'seven', method: 'echo' }, serve)).toEqual({ jsonrpc: '2.0', id: 'seven', result: undefined });
    expect(await answer({ jsonrpc: '2.0', id: null, method: 'nothing' }, serve)).toEqual({ jsonrpc: '2.0', id: null, result: undefined });
  });

  it('answers a failure with JSON-RPC’s code for it, and the failure’s own name and code beside', async () => {
    expect(await answer({ jsonrpc: '2.0', id: 1, method: 'fail' }, serve)).toEqual({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'The disk is not there.', data: { name: 'PortError', code: 'unavailable' } } });
    expect(await answer({ jsonrpc: '2.0', id: 2, method: 'absent' }, serve)).toMatchObject({ id: 2, error: { code: -32601, data: { name: 'ApiError', code: 'unknown-method' } } });
    expect(await answer({ jsonrpc: '2.0', id: 3, method: 'picky' }, serve)).toMatchObject({ id: 3, error: { code: -32602, message: 'The input of picky is not valid: title.' } });
    expect(await answer({ jsonrpc: '2.0', id: 4, method: 42 }, serve)).toMatchObject({ id: 4, error: { code: -32601 } });
  });

  it('runs a notification and answers nothing', async () => {
    const ran: unknown[] = [];
    const noting: Serve = (method, input) => {
      ran.push([method, input]);
      return serve(method, input);
    };
    expect(await answer({ jsonrpc: '2.0', method: 'echo', params: 'told' }, noting)).toBe(undefined);
    expect(await answer({ jsonrpc: '2.0', method: 'fail' }, noting)).toBe(undefined);
    expect(ran).toEqual([
      ['echo', 'told'],
      ['fail', undefined],
    ]);
  });

  it('refuses what is not a request, and runs nothing for it', async () => {
    const invalid: RpcResponse = { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'This is not a JSON-RPC 2.0 request.' } };
    for (const message of [null, undefined, 42, 'echo', [], [{ jsonrpc: '2.0', id: 1, method: 'echo' }], {}, { method: 'echo', id: 1 }, { jsonrpc: '1.0', id: 1, method: 'echo' }, { jsonrpc: '2.0', id: {}, method: 'echo' }]) expect(await answer(message, never)).toEqual(invalid);
    // A response is not ours to answer.
    for (const message of [{ jsonrpc: '2.0', id: 1, result: 1 }, { jsonrpc: '2.0', id: 1, error: { code: 1, message: 'x' } }, { jsonrpc: '2.0', id: 1 }]) expect(await answer(message, never)).toBe(undefined);
  });

  it('never throws, whatever serves throws', async () => {
    expect(await answer({ jsonrpc: '2.0', id: 1, method: 'x' }, () => Promise.reject(new PortError('closed', 'It was closed.')))).toEqual({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'It was closed.', data: { name: 'PortError', code: 'closed' } } });
  });
});

describe('a call over a transport that answers', () => {
  it('sends one request for each call and gives its reply', async () => {
    const sent: unknown[] = [];
    const send = sendOver(async (message) => {
      sent.push(message);
      return structuredClone(await answer(structuredClone(message), serve));
    });
    expect(await send('echo', { bytes: Uint8Array.of(1, 2), missing: undefined })).toEqual({ ok: true, value: { bytes: Uint8Array.of(1, 2), missing: undefined } });
    expect(await send('nothing', undefined)).toEqual({ ok: true, value: undefined });
    expect(await send('fail', {})).toEqual({ ok: false, error: { name: 'PortError', code: 'unavailable', message: 'The disk is not there.' } });
    expect(await send('absent', {})).toEqual({ ok: false, error: { name: 'ApiError', code: 'unknown-method', message: 'There is no such method.' } });
    expect(sent).toEqual([
      { jsonrpc: '2.0', id: 1, method: 'echo', params: { bytes: Uint8Array.of(1, 2), missing: undefined } },
      { jsonrpc: '2.0', id: 2, method: 'nothing', params: undefined },
      { jsonrpc: '2.0', id: 3, method: 'fail', params: {} },
      { jsonrpc: '2.0', id: 4, method: 'absent', params: {} },
    ]);
  });

  it('gives a failure as a reply when the transport fails, or answers with something else', async () => {
    expect(await sendOver(() => Promise.reject(new PortError('unavailable', 'No network.')))('echo', 1)).toEqual({ ok: false, error: { name: 'PortError', code: 'unavailable', message: 'No network.' } });
    for (const strange of [undefined, null, 'ok', 42, [], { ok: true }]) expect(await sendOver(() => Promise.resolve(strange))('echo', 1)).toEqual({ ok: false, error: { name: 'PortError', code: 'unknown', message: 'The answer was not a JSON-RPC 2.0 response.' } });
    // Another server's error has no name or code of ours. JSON-RPC's own codes are still understood.
    expect(await sendOver(() => Promise.resolve({ jsonrpc: '2.0', id: 1, error: { code: -32601, message: 'Method not found' } }))('echo', 1)).toEqual({ ok: false, error: { name: 'ApiError', code: 'unknown-method', message: 'Method not found' } });
    expect(await sendOver(() => Promise.resolve({ jsonrpc: '2.0', id: 1, error: 'broken' }))('echo', 1)).toEqual({ ok: false, error: { name: 'ApiError', code: null, message: 'Something went wrong.' } });
  });
});

describe('two ends of a channel', () => {
  it('pairs each call with its answer, in whatever order the answers come', async () => {
    const { near, far } = pair();
    connect(far, slow);
    const { send } = connect(near);
    expect(await Promise.all([send('echo', 'slow'), send('echo', 'fast'), send('fail', {}), send('echo', Uint8Array.of(9))])).toEqual([
      { ok: true, value: 'slow' },
      { ok: true, value: 'fast' },
      { ok: false, error: { name: 'PortError', code: 'unavailable', message: 'The disk is not there.' } },
      { ok: true, value: Uint8Array.of(9) },
    ]);
  });

  it('lets both ends call each other over the one channel', async () => {
    const { near, far } = pair();
    const page = connect(near, async (method) => ({ ok: true, value: `page did ${String(method)}` }));
    const host = connect(far, serve);
    expect(await page.send('echo', 'to the host')).toEqual({ ok: true, value: 'to the host' });
    expect(await host.send('refresh', {})).toEqual({ ok: true, value: 'page did refresh' });
  });

  it('refuses a request at an end that serves nothing', async () => {
    const { near, far } = pair();
    connect(far);
    expect(await connect(near).send('echo', 1)).toMatchObject({ ok: false, error: { code: 'unknown-method' } });
  });

  it('fails the calls still waiting when it is closed, and hears nothing after', async () => {
    const { near, far, posted } = pair();
    connect(far, () => new Promise<Reply>(() => undefined));
    const end = connect(near);
    const waiting = end.send('echo', 1);
    end.close();
    expect(await waiting).toEqual({ ok: false, error: { name: 'PortError', code: 'unavailable', message: 'The connection was closed. Try again.' } });

    const other = connect(near);
    const lost = other.send('echo', 2);
    other.close(new PortError('unavailable', 'The tab that held the data was closed.'));
    expect(await lost).toMatchObject({ ok: false, error: { message: 'The tab that held the data was closed.' } });
    expect(posted.length).toBe(2);
  });
});
