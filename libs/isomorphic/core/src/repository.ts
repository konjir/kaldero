import type { ListQuery, Page } from './list-query.ts';

/**
 * Reads of one entity's records. Use cases read through this. They write through the sync
 * engine (`put`, `remove`), which logs the change and updates what this reads, together.
 */
export interface Repository<T> {
  /** The record with this key, or null. */
  get(key: string): Promise<T | null>;
  list(query?: ListQuery<T>): Promise<Page<T>>;
}
