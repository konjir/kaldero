import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, PortError, type Condition, type ListQuery, type Page, type Scalar, type ScalarField, type SqlExecutor, type SqlRow, type SqlValue } from '@starter/core';

/**
 * How an entity's records are laid out in their view table. The sync engine writes the table
 * through this, and repositories read it through this.
 */
export interface TableDefinition<T> {
  /** The name of the entity, as in its `EntityDefinition`. */
  readonly entity: string;
  readonly table: string;
  /** The primary key: the tie-break that makes every ordering total. */
  readonly key: ScalarField<T>;
  /** The column that holds each field. */
  readonly columns: { readonly [F in keyof T & string]: string };
  /** The row for a record, keyed by column name. */
  toRow(record: T): Readonly<Record<string, SqlValue>>;
  fromRow(row: SqlRow): T;
}

/** A table definition whose record type the storage doesn't need to know. Every `TableDefinition<T>` is one. */
export interface AnyTableDefinition {
  readonly entity: string;
  readonly table: string;
  readonly key: string;
  readonly columns: Readonly<Record<string, string>>;
  toRow(record: never): Readonly<Record<string, SqlValue>>;
}

interface Ordering {
  readonly field: string;
  readonly column: string;
  readonly descending: boolean;
}

export const quote = (identifier: string): string => `"${identifier.replaceAll('"', '""')}"`;
const encode = (value: Scalar): SqlValue => (typeof value === 'boolean' ? Number(value) : value);
const invalid = (message: string): PortError => new PortError('invalid', message);

const COMPARISONS = { lt: '<', lte: '<=', gt: '>', gte: '>=' } as const;

function conditionSql(column: string, condition: Condition<Scalar>, params: SqlValue[]): string[] {
  const tests: string[] = [];
  for (const [operator, operand] of Object.entries(condition) as [keyof Condition<Scalar>, unknown][]) {
    if (operand === undefined) continue;
    switch (operator) {
      case 'eq':
      case 'ne':
        // "is" compares null as a value, so { ne: 1 } keeps records where the field is null.
        tests.push(`${column} ${operator === 'eq' ? 'is' : 'is not'} ?`);
        params.push(encode(operand as Scalar));
        break;
      case 'lt':
      case 'lte':
      case 'gt':
      case 'gte':
        tests.push(`${column} ${COMPARISONS[operator]} ?`);
        params.push(encode(operand as Scalar));
        break;
      case 'in': {
        const values = operand as readonly Scalar[];
        const present = values.filter((value) => value !== null);
        const options = [...(present.length > 0 ? [`${column} in (${present.map(() => '?').join(', ')})`] : []), ...(present.length < values.length ? [`${column} is null`] : [])];
        params.push(...present.map(encode));
        tests.push(options.length > 0 ? `(${options.join(' or ')})` : '0');
        break;
      }
      case 'startsWith':
        tests.push(`instr(${column}, ?) = 1`);
        params.push(String(operand));
        break;
      default:
        throw invalid(`Unknown filter "${String(operator)}".`);
    }
  }
  return tests;
}

/**
 * The rows that sort after the cursor. SQLite puts null before every value when ascending, so
 * "after" has to say what null means for each direction; a plain comparison would drop nulls.
 */
function afterCursorSql(order: readonly Ordering[], values: readonly SqlValue[], params: SqlValue[]): string {
  const alternatives: string[] = [];
  for (const [index, { column, descending }] of order.entries()) {
    const value = values[index] ?? null;
    const tied = order.slice(0, index).map((earlier, position) => {
      params.push(values[position] ?? null);
      return `${earlier.column} is ?`;
    });
    let beyond: string;
    if (value === null) beyond = descending ? '0' : `${column} is not null`;
    else {
      params.push(value);
      beyond = descending ? `(${column} < ? or ${column} is null)` : `${column} > ?`;
    }
    alternatives.push([...tied, beyond].join(' and '));
  }
  return `(${alternatives.map((alternative) => `(${alternative})`).join(' or ')})`;
}

function readCursor(cursor: string, signature: string, length: number): SqlValue[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(cursor);
  } catch {
    parsed = undefined;
  }
  const [order, values] = Array.isArray(parsed) ? (parsed as unknown[]) : [];
  const usable = order === signature && Array.isArray(values) && values.length === length && values.every((value) => value === null || typeof value === 'string' || typeof value === 'number');
  if (!usable) throw invalid('This page cursor does not belong to this query. Pass `next` from the previous page, and keep the same order.');
  return values as SqlValue[];
}

/** The record with this key, or null. */
export async function getRecord<T>(sql: SqlExecutor, definition: TableDefinition<T>, key: string): Promise<T | null> {
  const columns = definition.columns as Readonly<Record<string, string>>;
  const rows = await sql.all(`select ${Object.values(columns).map(quote).join(', ')} from ${quote(definition.table)} where ${quote(columns[definition.key] ?? '')} = ?`, [key]);
  return rows[0] === undefined ? null : definition.fromRow(rows[0]);
}

/** Runs a `ListQuery` against a table. Every repository lists through this, so they all sort, filter and page alike. */
export async function listRecords<T>(sql: SqlExecutor, definition: TableDefinition<T>, query: ListQuery<T> = {}): Promise<Page<T>> {
  const columns = definition.columns as Readonly<Record<string, string>>;
  const columnOf = (field: string): string => {
    const column = columns[field];
    if (column === undefined) throw invalid(`"${field}" is not a field of ${definition.table}.`);
    return quote(column);
  };
  const limit = query.limit ?? DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) throw invalid(`A page holds 1 to ${MAX_PAGE_SIZE} records.`);

  const order: Ordering[] = [];
  for (const { field, direction } of query.orderBy ?? []) {
    if (order.some((earlier) => earlier.field === field)) throw invalid(`"${field}" appears twice in the order.`);
    order.push({ field, column: columnOf(field), descending: direction === 'desc' });
  }
  if (!order.some((ordering) => ordering.field === definition.key)) order.push({ field: definition.key, column: columnOf(definition.key), descending: false });

  const params: SqlValue[] = [];
  const tests: string[] = [];
  for (const [field, filter] of Object.entries(query.where ?? {}) as [string, Scalar | Condition<Scalar> | undefined][]) {
    if (filter === undefined) continue;
    const condition: Condition<Scalar> = typeof filter === 'object' && filter !== null ? filter : { eq: filter };
    tests.push(...conditionSql(columnOf(field), condition, params));
  }
  const signature = order.map((ordering) => `${ordering.field}${ordering.descending ? '-' : '+'}`).join(',');
  if (query.after !== undefined) tests.push(afterCursorSql(order, readCursor(query.after, signature, order.length), params));

  const rows = await sql.all(
    `select ${Object.values(columns).map(quote).join(', ')} from ${quote(definition.table)}
     ${tests.length > 0 ? `where ${tests.join(' and ')}` : ''}
     order by ${order.map((ordering) => `${ordering.column} ${ordering.descending ? 'desc' : 'asc'}`).join(', ')}
     limit ?`,
    [...params, limit + 1],
  );
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  const hasMore = rows.length > limit && last !== undefined;
  // The cursor is the last row's values for the ordering fields, which is all "after" needs.
  const next = hasMore ? JSON.stringify([signature, order.map((ordering) => last[columns[ordering.field] ?? ''] ?? null)]) : null;
  return { items: shown.map((row) => definition.fromRow(row)), next };
}
