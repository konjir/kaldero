import type { Cursor, ImmutableStore } from './immutable-store.ts';

export interface ReplicateOptions<K, T> {
  readonly from: ImmutableStore<K, T>;
  readonly to: ImmutableStore<K, T>;
  /** Copy only these. For example, only recent photos. Items not selected are passed over for good. */
  readonly select?: (key: K) => boolean;
  /** Checked before an item is written. An item that fails is not copied, and is tried again next time. */
  readonly verify?: (key: K, value: T) => Promise<boolean>;
  /** Resume from here, without listing what came before. */
  readonly after?: Cursor | undefined;
  /** Stops between items. What was copied stays copied. */
  readonly signal?: AbortSignal | undefined;
}

export interface ReplicationResult<K> {
  /** Written to `to` by this run. */
  readonly copied: readonly K[];
  /** How many `to` already had. */
  readonly present: number;
  /** Failed `verify`. Not copied. */
  readonly rejected: readonly K[];
  /** Listed by `from`, which then had no value for them. Not copied. */
  readonly missing: readonly K[];
  /**
   * Where to resume next time: just after the last item before the first one that was rejected
   * or missing. Everything before it is settled, so a later run never has to look at it again.
   */
  readonly cursor: Cursor | undefined;
  /** False when the signal stopped the run before the listing ended. */
  readonly complete: boolean;
}

/**
 * Copies what `to` lacks from `from`. This is the whole of replication, because items never
 * change: there is nothing to merge and nothing to overwrite.
 *
 * Safe to stop, to repeat and to run from both ends at once. If a store fails, the error
 * reaches the caller and the items already copied stay copied; run it again to carry on.
 */
export async function replicate<K, T>(options: ReplicateOptions<K, T>): Promise<ReplicationResult<K>> {
  const { from, to, select, verify, signal } = options;
  const copied: K[] = [];
  const rejected: K[] = [];
  const missing: K[] = [];
  let present = 0;
  let cursor = options.after;
  let settled = true;
  const result = (complete: boolean): ReplicationResult<K> => ({ copied, present, rejected, missing, cursor, complete });

  for await (const { key, cursor: next } of from.list(options.after)) {
    if (signal?.aborted === true) return result(false);
    let unsettled: K[] | undefined;
    if (select === undefined || select(key)) {
      if ((await to.has?.(key)) === true) present += 1;
      else {
        const value = await from.get(key);
        if (value === null) unsettled = missing;
        else if (verify !== undefined && !(await verify(key, value))) unsettled = rejected;
        else if ((await to.putIfAbsent(key, value)) === 'created') copied.push(key);
        else present += 1;
      }
    }
    if (unsettled !== undefined) {
      unsettled.push(key);
      settled = false;
    }
    if (settled) cursor = next;
  }
  return result(true);
}
