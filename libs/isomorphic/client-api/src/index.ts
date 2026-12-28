// What carries a call to an API across a boundary, and checks it on the way. It names no transport.
export { listArguments, storageMethods, type ArgumentsOf, type MethodName, type MethodsOf } from './methods.ts';
export { share, type Started } from './share.ts';
export { ApiError, createClient, createHandler, failed, type ApiFailure, type Reply } from './transport.ts';
export type { ImportSummary, StorageApi, StorageStatus } from '@starter/core';
