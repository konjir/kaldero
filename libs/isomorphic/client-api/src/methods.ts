import type { ListQuery, StorageApi } from '@starter/core';
import { z } from 'zod';

/** Every method of an API, as "group.method". */
export type MethodName<Api> = { [Group in keyof Api & string]: `${Group}.${keyof Api[Group] & string}` }[keyof Api & string];

/** The arguments of one method of an API. */
export type ArgumentsOf<Api, Method extends MethodName<Api>> = Method extends `${infer Group extends keyof Api & string}.${infer Name}`
  ? Name extends keyof Api[Group]
    ? Api[Group][Name] extends (...args: infer Arguments) => unknown
      ? Arguments
      : never
    : never
  : never;

/**
 * The arguments of every method of an API, as schemas. Whatever receives a call from another
 * process or tab checks it against these before it runs anything. An app declares its own with
 * `satisfies MethodsOf<its API>`, so that a method that is missing, or whose schema doesn't
 * match its arguments, is a type error.
 */
export type MethodsOf<Api> = { [Method in MethodName<Api>]: z.ZodType<ArgumentsOf<Api, Method>> };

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

/** The arguments of the storage use cases, which every app's API has. An app spreads these into its own. */
export const storageMethods = {
  'storage.status': none,
  'storage.persist': none,
  'storage.exportData': none,
  'storage.importData': z.tuple([bytes]),
} satisfies MethodsOf<{ storage: StorageApi }>;
