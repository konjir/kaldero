import { storageMethods, type MethodName as MethodNameOf, type MethodsOf } from '@starter/client-api';
import type { Api } from '@starter/starter-core';

/**
 * The API the UI calls. Its shape comes from the core's use cases; this package adds only what
 * is needed to carry a call across a boundary, and names no transport.
 */
export type ClientApi = Api;

/** Every method, as "group.method". */
export type MethodName = MethodNameOf<ClientApi>;

/**
 * The arguments of every method, as schemas. Whatever receives a call from another process or
 * tab checks it against these before it runs anything. A method that is missing here, or whose
 * schema doesn't match its arguments, is a type error. The `feature` generator adds to this.
 */
export const methods = {
  ...storageMethods,
} satisfies MethodsOf<ClientApi>;
