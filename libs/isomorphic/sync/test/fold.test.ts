import { describe, expect, it } from 'bun:test';
import * as fc from 'fast-check';
import { assertDefinitions, defineEntity, fold, formatHlc, hlcOrder, reduceRecord, restoreOnLaterEdit, type Change, type ChangeOrder, type DeletePolicy, type FoldTarget } from '../src/index.ts';

interface Card {
  readonly id: string;
  readonly text: string;
  readonly votes: number;
  readonly labels: readonly string[];
}

const card = defineEntity({
  name: 'card',
  schemaVersion: 2,
  keyOf: (record: Card) => record.id,
  parse(input): Card {
    const { id, text, votes = 0, labels = [] } = input as Partial<Card>;
    if (typeof id !== 'string' || typeof text !== 'string' || typeof votes !== 'number' || !Array.isArray(labels)) throw new Error('Not a card.');
    return { id, text, votes, labels };
  },
  // Version 1 called the text "body".
  upcasters: { 1: ({ body, ...rest }) => (body === undefined ? rest : { ...rest, text: body }) },
  merge: {
    votes: (current, incoming) => (current ?? 0) + incoming,
    labels: (current, incoming) => [...new Set([...(current ?? []), ...incoming])].toSorted(),
  },
});

/** A log and a view, in memory. */
function memoryTarget(): FoldTarget & { log: Change[]; view: Map<string, unknown>; append(changes: readonly Change[]): Change[] } {
  const log: Change[] = [];
  const view = new Map<string, unknown>();
  return {
    log,
    view,
    append(changes) {
      const added = changes.filter((change) => !log.some((held) => held.id === change.id));
      log.push(...added);
      return added;
    },
    history: (entity, entityId) => Promise.resolve(log.filter((change) => change.entity === entity && change.entityId === entityId)),
    write(entity, entityId, record) {
      if (record === null) view.delete(`${entity}/${entityId}`);
      else view.set(`${entity}/${entityId}`, record);
      return Promise.resolve();
    },
  };
}

// Histories: a few devices and records, clocks that tie often, both schema versions, a newer
// version this app can't read, and an entity it has never heard of.
const history: fc.Arbitrary<Change[]> = fc
  .array(
    fc.record({
      deviceId: fc.constantFrom('phone', 'laptop', 'tablet'),
      time: fc.nat(6),
      counter: fc.nat(1),
      schemaVersion: fc.constantFrom(1, 2, 2, 2, 3),
      entity: fc.constantFrom('card', 'card', 'card', 'card', 'unheard-of'),
      entityId: fc.constantFrom('a', 'b', 'c'),
      operation: fc.constantFrom<Change['operation']>('put', 'put', 'put', 'delete'),
      text: fc.option(fc.string({ maxLength: 4 }), { nil: undefined }),
      votes: fc.option(fc.integer({ min: -3, max: 3 }), { nil: undefined }),
      labels: fc.option(fc.array(fc.constantFrom('x', 'y', 'z'), { maxLength: 2 }), { nil: undefined }),
    }),
    { maxLength: 30 },
  )
  .map((drafts) =>
    drafts.map(({ time, counter, text, votes, labels, ...draft }, index): Change => {
      const fields: Record<string, unknown> = { id: draft.entityId };
      if (text !== undefined) fields[draft.schemaVersion === 1 ? 'body' : 'text'] = text;
      if (votes !== undefined) fields['votes'] = votes;
      if (labels !== undefined) fields['labels'] = labels;
      return { ...draft, id: `change-${String(index).padStart(3, '0')}`, timestamp: formatHlc(1_800_000_000_000 + time, counter), fields: draft.operation === 'delete' ? {} : fields };
    }),
  );

const deviceFirst: ChangeOrder = { name: 'device-first', compare: (left, right) => left.deviceId.localeCompare(right.deviceId) || hlcOrder.compare(left, right) };
const variation = fc.record({ order: fc.constantFrom(undefined, deviceFirst), deletes: fc.constantFrom<DeletePolicy | undefined>(undefined, restoreOnLaterEdit) });
const viewOf = (target: { view: Map<string, unknown> }): [string, unknown][] => [...target.view].toSorted(([left], [right]) => left.localeCompare(right));

const at = (time: number, change: Partial<Change>): Change => ({ id: `c${time}`, deviceId: 'phone', timestamp: formatHlc(time, 0), schemaVersion: 2, entity: 'card', entityId: 'a', operation: 'put', fields: {}, ...change });

async function foldAll(changes: readonly Change[], options: { order: ChangeOrder | undefined; deletes: DeletePolicy | undefined }): Promise<ReturnType<typeof memoryTarget>> {
  const target = memoryTarget();
  await fold({ changes: target.append(changes), definitions: [card], target, ...options });
  return target;
}

describe('fold', () => {
  it('builds the same view whatever order the changes arrive in, in whatever pieces, however often repeated', async () => {
    await fc.assert(
      fc.asyncProperty(history, variation, fc.array(fc.nat(), { minLength: 80, maxLength: 80 }), async (changes, options, dice) => {
        const expected = viewOf(await foldAll(changes, options));

        const next = (index: number, limit: number): number => (dice[index % dice.length] ?? 0) % limit;
        const arriving = [...changes, ...changes.filter((_, index) => next(index, 3) === 0)];
        for (let index = arriving.length - 1; index > 0; index -= 1) {
          const swap = next(index + 7, index + 1);
          [arriving[index], arriving[swap]] = [arriving[swap]!, arriving[index]!];
        }
        const target = memoryTarget();
        for (let piece = 0; arriving.length > 0; piece += 1) {
          const delivered = arriving.splice(0, 1 + next(piece + 31, 5));
          // Folding only what is new is enough, and folding what is not new does no harm.
          const added = target.append(delivered);
          await fold({ changes: next(piece, 2) === 0 ? added : delivered, definitions: [card], target, ...options });
        }
        expect(viewOf(target)).toEqual(expected);
      }),
    );
  });

  it('agrees with reducing each record from its whole history, and counts what it could not apply', async () => {
    await fc.assert(
      fc.asyncProperty(history, variation, async (changes, options) => {
        const target = memoryTarget();
        const result = await fold({ changes: target.append(changes), definitions: [card], target, ...options });

        const cards = changes.filter((change) => change.entity === 'card');
        const records = [...new Set(cards.map((change) => change.entityId))];
        let held = 0;
        for (const entityId of records) {
          const reduced = reduceRecord(
            card,
            cards.filter((change) => change.entityId === entityId),
            options,
          );
          held += reduced.held;
          expect(target.view.get(`card/${entityId}`) ?? null).toEqual(reduced.record as Card | null);
        }
        expect(result.written + result.removed).toBe(records.length);
        expect(result.written).toBe(target.view.size);
        // Nothing is dropped: a change from a newer app or for an unknown entity is counted and stays in the log.
        expect(result.held).toBe(held);
        expect(held).toBe(cards.filter((change) => change.schemaVersion === 3).length);
        expect(result.unknown).toBe(changes.length - cards.length);
        expect(target.log.length).toBe(changes.length);
      }),
    );
  });

  it('applies deletes as the policy says', () => {
    fc.assert(
      fc.property(history, (changes) => {
        for (const entityId of ['a', 'b', 'c']) {
          const readable = changes.filter((change) => change.entity === 'card' && change.entityId === entityId && change.schemaVersion <= 2);
          const last = readable.toSorted(hlcOrder.compare).at(-1);
          // By default deletes are final: one delete anywhere in the history is enough.
          const deleted = readable.some((change) => change.operation === 'delete');
          expect(reduceRecord(card, readable).deleted).toBe(deleted);
          if (deleted) expect(reduceRecord(card, readable)).toEqual({ record: null, deleted: true, invalid: false, held: 0 });
          // With restoring deletes, the last change decides whether there is a record at all.
          if (last?.operation === 'delete') expect(reduceRecord(card, readable, { deletes: restoreOnLaterEdit }).deleted).toBe(true);
          if (last?.operation === 'put') expect(reduceRecord(card, readable, { deletes: restoreOnLaterEdit }).deleted).toBe(false);
        }
      }),
    );
  });

  it('brings old changes forward, merges by policy, and restores a deleted record only when the policy says so', () => {
    const changes = [
      at(1, { schemaVersion: 1, fields: { id: 'a', body: 'written by version 1', votes: 2, labels: ['y'] } }),
      at(2, { fields: { votes: 3, labels: ['x'] } }),
      at(3, { operation: 'delete' }),
      at(4, { fields: { votes: 1 } }),
    ];
    expect(reduceRecord(card, changes.slice(0, 2)).record).toEqual({ id: 'a', text: 'written by version 1', votes: 5, labels: ['x', 'y'] });
    expect(reduceRecord(card, changes.slice(0, 3)).record).toBe(null);
    expect(reduceRecord(card, changes).record).toBe(null);
    expect(reduceRecord(card, changes, { deletes: restoreOnLaterEdit }).record).toEqual({ id: 'a', text: 'written by version 1', votes: 6, labels: ['x', 'y'] });
  });

  it('keeps a record out of the view while its fields do not make a valid one', () => {
    const partial: Change = { id: 'c1', deviceId: 'phone', timestamp: formatHlc(1, 0), schemaVersion: 2, entity: 'card', entityId: 'a', operation: 'put', fields: { votes: 1 } };
    expect(reduceRecord(card, [partial])).toEqual({ record: null, deleted: false, invalid: true, held: 0 });
    expect(reduceRecord(card, [partial, { ...partial, id: 'c2', timestamp: formatHlc(2, 0), fields: { id: 'a', text: 'now complete' } }]).record).toEqual({ id: 'a', text: 'now complete', votes: 1, labels: [] });
  });

  it('refuses definitions that share a name or lack an upcaster', () => {
    expect(() => assertDefinitions([card, card])).toThrow('Two entities are named "card"');
    expect(() => assertDefinitions([{ ...card, upcasters: {} }])).toThrow('no upcaster from version 1');
  });
});
