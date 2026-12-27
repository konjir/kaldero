import type { Api, ListQuery } from '@starter/core';
import { z } from 'zod';

/**
 * The API the UI calls. Its shape comes from the core's use cases; this package adds only what
 * is needed to carry a call across a boundary, and names no transport.
 */
export type ClientApi = Api;

/** Every method, as "group.method". */
export type MethodName = { [Group in keyof ClientApi & string]: `${Group}.${keyof ClientApi[Group] & string}` }[keyof ClientApi & string];

type ArgumentsOf<Method extends MethodName> = Method extends `${infer Group extends keyof ClientApi & string}.${infer Name}`
  ? Name extends keyof ClientApi[Group]
    ? ClientApi[Group][Name] extends (...args: infer Arguments) => unknown
      ? Arguments
      : never
    : never
  : never;

const none = z.tuple([]);
const bytes = z.instanceof(Uint8Array);

const anyListQuery = z.strictObject({
  where: z.record(z.string(), z.unknown()).optional(),
  orderBy: z.array(z.strictObject({ field: z.string(), direction: z.enum(['asc', 'desc']).optional() })).optional(),
  limit: z.number().int().optional(),
  after: z.string().optional(),
});

/**
 * The arguments of a `list` method: one optional query. This checks the query's shape. Which
 * fields exist is the repository's to check, and it refuses a field it doesn't have.
 */
export const listArguments = <T>(): z.ZodType<[query?: ListQuery<T>]> => z.tuple([anyListQuery.optional()]) as unknown as z.ZodType<[query?: ListQuery<T>]>;

/**
 * The arguments of every method, as schemas. Whatever receives a call from another process or
 * tab checks it against these before it runs anything. A method that is missing here, or whose
 * schema doesn't match its arguments, is a type error. The `feature` generator adds to this.
 */
export const methods = {
  'storage.status': none,
  'storage.persist': none,
  'storage.exportData': none,
  'storage.importData': z.tuple([bytes]),
} satisfies { [Method in MethodName]: z.ZodType<ArgumentsOf<Method>> };

export const methodNames = Object.keys(methods) as MethodName[];
