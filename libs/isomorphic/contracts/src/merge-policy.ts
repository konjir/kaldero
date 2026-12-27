import { formatHlc, reduceRecord, type Change, type EntityDefinition, type ReduceOptions } from '@starter/sync';
import type { TestApi } from './test-api.ts';

function frozen<V>(value: V): V {
  if (typeof value === 'object' && value !== null) for (const inner of Object.values(Object.freeze(value))) frozen(inner);
  return value;
}

/** The same shuffles on every run, so that a failure can be repeated. */
function shuffles<V>(items: readonly V[], count: number): V[][] {
  let state = 20_260_101;
  const below = (limit: number): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return state % limit;
  };
  return Array.from({ length: count }, () => {
    const shuffled = [...items];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swap = below(index + 1);
      [shuffled[index], shuffled[swap]] = [shuffled[swap]!, shuffled[index]!];
    }
    return shuffled;
  });
}

/**
 * Checks an entity's merge policies: devices must reach the same record whatever order the
 * changes arrive in and however often they are repeated. Give it edits to one record, each the
 * fields of one change, as devices might make them at about the same time. The first must hold
 * every required field.
 *
 * The engine sorts changes before it merges them, so a policy that is a pure function passes.
 * One that reads a clock, uses randomness, keeps state or changes its arguments does not.
 */
export function mergePolicyContract<T>(definition: EntityDefinition<T>, edits: readonly { readonly [F in keyof T]?: T[F] }[], { describe, it, expect }: TestApi, options: ReduceOptions = {}): void {
  // Three devices, and timestamps that tie in pairs, so that the tie-breaks are exercised too.
  const changes: Change[] = edits.map((fields, index) => ({
    id: `change-${String(index).padStart(4, '0')}`,
    deviceId: `device-${index % 3}`,
    timestamp: formatHlc(1_800_000_000_000 + Math.floor(index / 2), 0),
    schemaVersion: definition.schemaVersion,
    entity: definition.name,
    entityId: 'record',
    operation: 'put',
    fields: frozen(JSON.parse(JSON.stringify(fields)) as Change['fields']),
  }));
  const merged = (history: readonly Change[]): unknown => reduceRecord(definition, history, options).record;

  describe(`Merge policy contract: ${definition.name}`, () => {
    it('merges the edits into a record the definition accepts', async () => {
      const result = reduceRecord(definition, changes, options);
      expect(result.invalid).toBe(false);
      expect(result.record === null).toBe(false);
      await Promise.resolve();
    });

    it('gives the same record whatever order the changes arrive in', async () => {
      const expected = merged(changes);
      for (const shuffled of shuffles(changes, 200)) expect(merged(shuffled)).toEqual(expected);
      await Promise.resolve();
    });

    it('gives the same record when changes are repeated', async () => {
      const expected = merged(changes);
      expect(merged([...changes, ...changes])).toEqual(expected);
      for (const shuffled of shuffles([...changes, ...changes.slice(0, Math.ceil(changes.length / 2))], 50)) expect(merged(shuffled)).toEqual(expected);
      await Promise.resolve();
    });

    it('gives the same record every time, and leaves the changes as they were', async () => {
      const before = JSON.stringify(changes);
      const first = JSON.stringify(merged(changes));
      for (let run = 0; run < 5; run += 1) expect(JSON.stringify(merged(changes))).toBe(first);
      expect(JSON.stringify(changes)).toBe(before);
      await Promise.resolve();
    });
  });
}
