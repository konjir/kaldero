import type { Change } from './change.ts';
import { deletesAreFinal, type AnyEntityDefinition, type DeletePolicy } from './entity.ts';
import { hlcOrder, type ChangeOrder } from './order.ts';
import { upcast } from './upcast.ts';

export interface Reduced {
  /** The record as it now stands, or null when it is deleted, invalid or has no data yet. */
  readonly record: unknown;
  readonly deleted: boolean;
  /** True when the merged fields didn't parse. The changes stay in the log. */
  readonly invalid: boolean;
  /** Changes written by a newer app, which this one can't read yet. They wait in the log. */
  readonly held: number;
}

export interface ReduceOptions {
  readonly order?: ChangeOrder | undefined;
  readonly deletes?: DeletePolicy | undefined;
}

/**
 * The current state of one record, from every change ever made to it.
 *
 * The changes may come in any order and may repeat. They are deduplicated, brought to the
 * current schema version, sorted into the total order and then applied one by one. Since the
 * result depends only on the set of changes, every device that holds the same changes computes
 * the same record, and computing it again changes nothing.
 */
export function reduceRecord(definition: AnyEntityDefinition, changes: Iterable<Change>, options: ReduceOptions = {}): Reduced {
  const order = options.order ?? hlcOrder;
  const deletes = options.deletes ?? deletesAreFinal;
  const seen = new Set<string>();
  const readable: Change[] = [];
  let held = 0;
  for (const change of changes) {
    if (seen.has(change.id)) continue;
    seen.add(change.id);
    const current = upcast(change, definition);
    if (current === undefined) held += 1;
    else readable.push(current);
  }
  readable.sort((left, right) => order.compare(left, right));

  const fields: Record<string, unknown> = {};
  let tombstone: Change | undefined;
  let written = false;
  for (const change of readable) {
    if (change.operation === 'delete') {
      tombstone = change;
      continue;
    }
    if (tombstone !== undefined && !deletes.restores(change, tombstone)) continue;
    tombstone = undefined;
    written = true;
    for (const [name, incoming] of Object.entries(change.fields)) {
      const policy = definition.merge?.[name] as ((current: unknown, incoming: unknown) => unknown) | undefined;
      fields[name] = policy === undefined ? incoming : policy(fields[name], incoming);
    }
  }
  if (tombstone !== undefined) return { record: null, deleted: true, invalid: false, held };
  if (!written) return { record: null, deleted: false, invalid: false, held };
  try {
    return { record: definition.parse(fields), deleted: false, invalid: false, held };
  } catch {
    return { record: null, deleted: false, invalid: true, held };
  }
}
