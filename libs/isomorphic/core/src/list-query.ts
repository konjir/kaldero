import { z } from './zod.ts';

/** A value a record can be filtered and sorted by. */
export type Scalar = string | number | boolean | null;

/** The names of a record's fields that hold scalars. Only these can be filtered and sorted. */
export type ScalarField<T> = { [F in keyof T & string]: T[F] extends Scalar ? F : never }[keyof T & string];

/** A test on one field. Several tests in one condition must all hold. */
export interface Condition<V> {
  readonly eq?: V;
  readonly ne?: V;
  readonly lt?: V;
  readonly lte?: V;
  readonly gt?: V;
  readonly gte?: V;
  readonly in?: readonly V[];
  /** Exact and case-sensitive. */
  readonly startsWith?: string;
}

/** Per field: a value it must equal, or a condition. All fields must match. */
export type Where<T> = { readonly [F in ScalarField<T>]?: T[F] | Condition<T[F]> };

export interface OrderBy<T> {
  readonly field: ScalarField<T>;
  readonly direction?: 'asc' | 'desc';
}

/**
 * The one way to ask any repository for a list. Results are always in a total order: after the
 * fields in `orderBy`, records are ordered by their key. So paging never repeats or skips a
 * record, even while records are being added and removed.
 *
 * This is the order records are shown in. It has nothing to do with the order in which the
 * sync engine applies changes.
 */
export interface ListQuery<T> {
  readonly where?: Where<T> | undefined;
  readonly orderBy?: readonly OrderBy<T>[] | undefined;
  /** How many records to return: 1 to 500. The default is 50. */
  readonly limit?: number | undefined;
  /** `next` from the previous page. The query must otherwise be the same. */
  readonly after?: string | undefined;
}

export interface Page<T> {
  readonly items: readonly T[];
  /** Pass as `after` to get the next page. Null on the last page. */
  readonly next: string | null;
}

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 500;

const anyListQuery = z.strictObject({
  where: z.record(z.string(), z.unknown()).optional(),
  orderBy: z.array(z.strictObject({ field: z.string(), direction: z.enum(['asc', 'desc']).optional() })).optional(),
  limit: z.number().int().optional(),
  after: z.string().optional(),
});

/**
 * The input of a method that lists records: a query, every part of which may be left out. This
 * checks the query's shape. Which fields exist is the repository's to check, and it refuses a
 * field it doesn't have.
 */
export const listQuery = <T>(): z.ZodType<ListQuery<T>> => anyListQuery as unknown as z.ZodType<ListQuery<T>>;
