import { createPending, PortError } from '@konjir/core';
import type { Send } from './client.ts';
import { failed, refused, type ApiFailure, type Reply } from './reply.ts';

// Every call that crosses a boundary crosses it as a JSON-RPC 2.0 message, whatever carries it:
// IPC, a web view's messages, a socket, HTTP. A message is plain data. It may hold bytes and
// `undefined`, which a transport that carries only text keeps with `toWire` and `fromWire`.

/** A call. With an `id` it is answered; without one it is a notification, which is run and not answered. */
export interface RpcRequest {
  readonly jsonrpc: '2.0';
  readonly id?: number | string | null;
  readonly method: string;
  readonly params?: unknown;
}

export interface RpcError {
  readonly code: number;
  readonly message: string;
  /** For a method that failed: the failure's `name` and `code`, as an `ApiFailure` has them. */
  readonly data?: unknown;
}

/** The answer to the request with the same `id`. A method that gives nothing has no `result`. */
export type RpcResponse = { readonly jsonrpc: '2.0'; readonly id: number | string | null; readonly result?: unknown } | { readonly jsonrpc: '2.0'; readonly id: number | string | null; readonly error: RpcError };

/** The error codes used here. All but the last are JSON-RPC's own; a method that failed is `failed`. */
export const RPC_CODE = { parseError: -32700, invalidRequest: -32600, methodNotFound: -32601, invalidParams: -32602, failed: -32000 } as const;

/** The handler `compose` makes, with who is calling already settled by the transport's host. */
export type Serve = (method: unknown, input: unknown) => Promise<Reply>;

/** A transport that gives each message its answer: Electron's `invoke`, an HTTP request. */
export type Exchange = (message: unknown) => Promise<unknown>;

/** A transport that carries messages each way and pairs nothing: a socket, a web view's `postMessage`. */
export interface Channel {
  post(message: unknown): void;
  /** Calls `listener` with each message that arrives, until the function it returns is called. */
  receive(listener: (message: unknown) => void): () => void;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is number | string | null => typeof value === 'number' || typeof value === 'string' || value === null;

const CODES: Readonly<Record<string, number>> = { 'unknown-method': RPC_CODE.methodNotFound, 'invalid-input': RPC_CODE.invalidParams };

function errorOf({ name, code, message }: ApiFailure): RpcError {
  return { code: (code === null ? undefined : CODES[code]) ?? RPC_CODE.failed, message, data: { name, code } };
}

/** A response as a reply. What comes from the other side is untrusted, so anything may be missing. */
function replyOf(response: unknown): Reply {
  if (!isObject(response) || response['jsonrpc'] !== '2.0') return failed(new PortError('unknown', 'The answer was not a JSON-RPC 2.0 response.'));
  const { error } = response;
  if (error === undefined) return { ok: true, value: response['result'] };
  const { code, message, data } = isObject(error) ? error : {};
  const { name, code: kind } = isObject(data) ? data : {};
  const known = Object.keys(CODES).find((each) => CODES[each] === code) ?? null;
  return { ok: false, error: { name: typeof name === 'string' ? name : 'ApiError', code: typeof kind === 'string' ? kind : known, message: typeof message === 'string' ? message : 'Something went wrong.' } };
}

const isResponse = (message: unknown): message is Record<string, unknown> => isObject(message) && !('method' in message) && ('result' in message || 'error' in message || 'id' in message);

/**
 * Answers one message from outside. A request is given to `serve` and its reply comes back as
 * a response. A notification is given to `serve` and nothing comes back. Anything else is
 * refused, except a response, which is not ours to answer. It never throws.
 */
export async function answer(message: unknown, serve: Serve): Promise<RpcResponse | undefined> {
  if (isResponse(message)) return undefined;
  // Several requests in one message are not taken.
  if (!isObject(message) || message['jsonrpc'] !== '2.0' || !('method' in message) || !isId(message['id'] ?? null)) return { jsonrpc: '2.0', id: null, error: { code: RPC_CODE.invalidRequest, message: 'This is not a JSON-RPC 2.0 request.' } };
  const reply = await serve(message['method'], message['params']).catch(failed);
  const id = message['id'] as number | string | null | undefined;
  if (id === undefined) return undefined;
  return reply.ok ? { jsonrpc: '2.0', id, result: reply.value } : { jsonrpc: '2.0', id, error: errorOf(reply.error) };
}

/** Sends each call as one request over a transport that answers it. */
export function sendOver(exchange: Exchange): Send {
  let last = 0;
  return async (method, input) => {
    last += 1;
    try {
      return replyOf(await exchange({ jsonrpc: '2.0', id: last, method, params: input } satisfies RpcRequest));
    } catch (error) {
      return failed(error);
    }
  };
}

/** One end of a channel. */
export interface Peer {
  /** Sends a call to the other end and resolves with its reply. */
  readonly send: Send;
  /** Stops listening, and fails every call still waiting: with `reason`, or as `unavailable`. */
  close(reason?: Error): void;
}

/**
 * Joins one end of a channel. Calls sent from here are paired with their answers by `id`. With
 * `serve`, requests that arrive are answered too, so both ends may call each other.
 */
export function connect(channel: Channel, serve: Serve = () => Promise.resolve(refused('unknown-method', 'There is no such method.'))): Peer {
  const pending = createPending();
  const stop = channel.receive((message) => {
    if (isResponse(message)) {
      if (typeof message['id'] === 'number') pending.answer(message['id'], replyOf(message));
      return;
    }
    void answer(message, serve).then((response) => {
      if (response !== undefined) channel.post(response);
    });
  });
  return {
    send: (method, input) => (pending.ask((id) => channel.post({ jsonrpc: '2.0', id, method, params: input } satisfies RpcRequest)) as Promise<Reply>).catch(failed),
    close(reason = new PortError('unavailable', 'The connection was closed. Try again.')) {
      stop();
      pending.failAll(reason);
    },
  };
}
