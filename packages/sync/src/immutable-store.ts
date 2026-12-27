/** An opaque position in a store's listing. Pass it back as `after` to resume from there. */
export type Cursor = string;

export interface Listed<K> {
  readonly key: K;
  /** The position just after this item. */
  readonly cursor: Cursor;
}

/**
 * A set of items that never change once written. Because an item's key fixes its value,
 * copying between two stores needs no conflict handling: an item is either there or missing.
 */
export interface ImmutableStore<K, T> {
  /** Every item once, in an order that is stable for this store. `after` resumes a listing. */
  list(after?: Cursor): AsyncIterable<Listed<K>>;
  /** The item, or null when the store doesn't have it. */
  get(key: K): Promise<T | null>;
  /** Writes the item unless the key is already present. Never overwrites. */
  putIfAbsent(key: K, value: T): Promise<'created' | 'exists'>;
  /** Optional: whether the item is present, when the store can tell without fetching it. */
  has?(key: K): Promise<boolean>;
}
