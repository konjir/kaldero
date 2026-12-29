// Every method of an app's modules over HTTP. One address takes a JSON-RPC request and gives
// its response, so a method added to a module needs nothing here. It is built on Hono, which
// needs only web-standard requests and responses: the same host runs on Node, Bun and an edge runtime.
import { answer, failed, RPC_CODE, type Handle, type RpcResponse } from '@konjir/client-api';
import { fromText, toText, type SignIn } from '@konjir/core';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';

export interface HttpHostOptions {
  /** The handler that `compose` makes. */
  readonly handle: Handle;
  /** Finds out who is calling, from the token in each call's `Authorization: Bearer …` header. */
  readonly signIn: SignIn;
  /** The origins of the web pages that may call from a browser. None may, unless they are named here. */
  readonly origins?: readonly string[];
  /** The largest request taken, in bytes. A megabyte when left out. */
  readonly maxBytes?: number;
}

/** Where the calls go, and where a load balancer asks whether the server is up. */
export const RPC_PATH = '/rpc';
export const HEALTH_PATH = '/health';

const JSON_TYPE = { 'content-type': 'application/json' };
const refuse = (status: 400 | 413, code: number, message: string): Response => new Response(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code, message } } satisfies RpcResponse), { status, headers: JSON_TYPE });
const bearerOf = (header: string | undefined): string | null => /^Bearer +(\S+)$/i.exec(header ?? '')?.[1] ?? null;

/**
 * The host as a Hono app. Give its `fetch` to whatever serves HTTP on the runtime, and add to
 * it any route that is not a method: a webhook, a file to download.
 *
 * - `POST /rpc` takes one JSON-RPC request. The HTTP status says whether a message was taken:
 *   200 with its response, 204 for a notification, 400 for what is not JSON. What happened to
 *   the call is in the response, as it is over every other transport.
 * - `GET /health` answers 200 for as long as the server runs.
 *
 * Who is calling comes only from the `Authorization` header, which a browser never adds by
 * itself. So a page on another site can't call as the person looking at it.
 */
export function httpHost({ handle, signIn, origins = [], maxBytes = 1_048_576 }: HttpHostOptions): Hono {
  const app = new Hono();

  app.get(HEALTH_PATH, (c) => c.json({ ok: true }));
  app.use(RPC_PATH, cors({ origin: [...origins], allowMethods: ['POST'], allowHeaders: ['authorization', 'content-type'], maxAge: 600 }));
  app.post(RPC_PATH, bodyLimit({ maxSize: maxBytes, onError: () => refuse(413, RPC_CODE.invalidRequest, 'The request is too large.') }), async (c) => {
    let message: unknown;
    try {
      message = fromText(await c.req.text());
    } catch {
      return refuse(400, RPC_CODE.parseError, 'The request is not JSON.');
    }
    const token = bearerOf(c.req.header('authorization'));
    // Asked once for each call, and only when the call is run.
    const response = await answer(message, (method, input) => signIn.callerOf(token).then((caller) => handle(method, input, caller), failed));
    return response === undefined ? c.body(null, 204) : c.body(toText(response), 200, JSON_TYPE);
  });
  return app;
}
