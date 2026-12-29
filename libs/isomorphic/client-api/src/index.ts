// What stands between an app's modules and whoever calls them: the check on every call, the
// typed client, the JSON-RPC messages a call crosses a boundary as, and the sharing of one
// device's data between copies. It names no transport.
export { createClient, type Send } from './client.ts';
export { compose, methodsOf, type Handle, type NamedMethod } from './compose.ts';
export { overHttp, type OverHttpOptions } from './http.ts';
export { logged } from './logged.ts';
export { ApiError, failed, refused, type ApiFailure, type Reply } from './reply.ts';
export { answer, connect, RPC_CODE, sendOver, type Channel, type Exchange, type Peer, type RpcError, type RpcRequest, type RpcResponse, type Serve } from './rpc.ts';
export { share, type Started } from './share.ts';
