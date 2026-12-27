import type { Change } from './change.ts';
import type { AnyEntityDefinition } from './entity.ts';
import { reduceRecord, type ReduceOptions } from './reduce.ts';
import { assertUpcasters } from './upcast.ts';

/** Where fold reads history and writes current state. Storage supplies it, inside a transaction. */
export interface FoldTarget {
  /** Every logged change to one record, in any order. */
  history(entity: string, entityId: string): Promise<readonly Change[]>;
  /** Makes the view hold this record, or no record when null. */
  write(entity: string, entityId: string, record: unknown): Promise<void>;
}

export interface FoldOptions extends ReduceOptions {
  /** The changes that are new. They must already be in the log that `target.history` reads. */
  readonly changes: Iterable<Change> | AsyncIterable<Change>;
  readonly definitions: readonly AnyEntityDefinition[];
  readonly target: FoldTarget;
}

export interface FoldResult {
  /** Records the view now holds because of these changes. */
  readonly written: number;
  /** Records the view no longer holds: deleted, or their fields didn't parse. */
  readonly removed: number;
  /** Changes that a newer app wrote. They stay in the log until this app updates. */
  readonly held: number;
  /** Records whose merged fields didn't parse. */
  readonly invalid: number;
  /** Changes to entities this app has no definition for. They stay in the log. */
  readonly unknown: number;
}

/** Checks a set of definitions before they are used: unique names, and an upcaster for every version bump. */
export function assertDefinitions(definitions: readonly AnyEntityDefinition[]): void {
  const names = new Set<string>();
  for (const definition of definitions) {
    if (names.has(definition.name)) throw new Error(`Two entities are named "${definition.name}".`);
    names.add(definition.name);
    assertUpcasters(definition);
  }
}

/**
 * Turns changes into current state. For each record the changes touch, it reads that record's
 * whole history, reduces it, and writes the result to the view. It learns about an entity only
 * from its definition.
 *
 * Folding the same changes twice, or in a different order, writes the same view, because each
 * record is always computed from its full history. Rebuilding the view is this same function
 * given every change in the log.
 */
export async function fold(options: FoldOptions): Promise<FoldResult> {
  assertDefinitions(options.definitions);
  const definitions = new Map(options.definitions.map((definition) => [definition.name, definition]));
  const touched = new Map<string, { entity: string; entityId: string }>();
  let unknown = 0;
  for await (const change of options.changes) {
    if (definitions.has(change.entity)) touched.set(JSON.stringify([change.entity, change.entityId]), { entity: change.entity, entityId: change.entityId });
    else unknown += 1;
  }

  let written = 0;
  let removed = 0;
  let held = 0;
  let invalid = 0;
  for (const { entity, entityId } of touched.values()) {
    const reduced = reduceRecord(definitions.get(entity)!, await options.target.history(entity, entityId), options);
    await options.target.write(entity, entityId, reduced.record);
    if (reduced.record === null) removed += 1;
    else written += 1;
    held += reduced.held;
    if (reduced.invalid) invalid += 1;
  }
  return { written, removed, held, invalid, unknown };
}
