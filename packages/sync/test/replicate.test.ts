import { describe, expect, it } from 'bun:test';
import * as fc from 'fast-check';
import { replicate, type ImmutableStore } from '../src/index.ts';

/** A store of any key and value, in memory. Its cursor is a position in the order items were added. */
function store<K, T>(initial: readonly (readonly [K, T])[] = [], withHas = true): ImmutableStore<K, T> & { items(): [K, T][]; puts: number } {
  const entries: [K, T][] = [];
  const find = (key: K): [K, T] | undefined => entries.find(([held]) => JSON.stringify(held) === JSON.stringify(key));
  for (const [key, value] of initial) if (find(key) === undefined) entries.push([key, value]);
  const made = {
    puts: 0,
    items: () => entries.map(([key, value]) => [key, value] as [K, T]),
    async *list(after?: string) {
      for (let index = after === undefined ? 0 : Number(after); index < entries.length; index += 1) yield { key: entries[index]![0], cursor: String(index + 1) };
    },
    get: (key: K) => Promise.resolve(find(key)?.[1] ?? null),
    putIfAbsent(key: K, value: T) {
      made.puts += 1;
      if (find(key) !== undefined) return Promise.resolve('exists' as const);
      entries.push([key, value]);
      return Promise.resolve('created' as const);
    },
    ...(withHas ? { has: (key: K) => Promise.resolve(find(key) !== undefined) } : {}),
  };
  return made;
}

const numbers = (held: unknown): boolean => typeof held === 'number';
const sorted = <K, T>(items: [K, T][]): string[] => items.map((entry) => JSON.stringify(entry)).toSorted();
// Keys of several shapes: the function must not care what a key is.
const key = fc.oneof(fc.integer({ min: 0, max: 30 }), fc.string({ maxLength: 3 }), fc.tuple(fc.constantFrom('a', 'b'), fc.nat(5)));
const items = fc.array(fc.tuple(key, fc.oneof(fc.string(), fc.uint8Array({ maxLength: 4 }).map((bytes) => Array.from(bytes)))), { maxLength: 25 });

describe('replicate', () => {
  it('copies exactly what the other side lacks, and never overwrites', async () => {
    await fc.assert(
      fc.asyncProperty(items, items, fc.boolean(), async (left, right, withHas) => {
        const from = store(left);
        const to = store(right, withHas);
        const before = to.items();
        const result = await replicate({ from, to });

        const had = new Set(before.map(([held]) => JSON.stringify(held)));
        const lacked = from.items().filter(([held]) => !had.has(JSON.stringify(held)));
        expect(result.complete).toBe(true);
        expect(result.copied.map((copied) => JSON.stringify(copied)).toSorted()).toEqual(lacked.map(([held]) => JSON.stringify(held)).toSorted());
        expect(result.present).toBe(from.items().length - lacked.length);
        // What the other side had is untouched, even where the two disagreed about a key.
        expect(to.items().slice(0, before.length)).toEqual(before);
        expect(sorted(to.items())).toEqual(sorted([...before, ...lacked]));
        expect(sorted(from.items())).toEqual(sorted(store(left).items()));
      }),
    );
  });

  it('does nothing the second time, and both ways leaves both sides with everything', async () => {
    await fc.assert(
      fc.asyncProperty(items, items, async (left, right) => {
        // Items are immutable: where both sides have a key, they have the same value.
        const agreed = new Map(left.toReversed().map(([held, value]) => [JSON.stringify(held), value]));
        const a = store(left);
        const b = store(right.map(([held, value]) => [held, agreed.get(JSON.stringify(held)) ?? value] as const));
        await replicate({ from: a, to: b });
        await replicate({ from: b, to: a });
        expect(sorted(a.items())).toEqual(sorted(b.items()));

        const again = await replicate({ from: a, to: b });
        expect(again.copied).toEqual([]);
        expect(again.present).toBe(a.items().length);
      }),
    );
  });

  it('copies only what is selected', async () => {
    await fc.assert(
      fc.asyncProperty(items, async (left) => {
        const from = store(left);
        const to = store<unknown, unknown>();
        const result = await replicate({ from, to, select: numbers });
        expect(sorted(to.items())).toEqual(sorted(from.items().filter(([held]) => numbers(held))));
        expect(result.copied.length + result.present).toBe(to.items().length);
      }),
    );
  });

  it('can be stopped anywhere and resumed from its cursor without listing or copying anything twice', async () => {
    await fc.assert(
      fc.asyncProperty(items, fc.nat(30), async (left, stopAfter) => {
        const from = store(left);
        const to = store<unknown, unknown>([], false);
        const controller = new AbortController();
        let listed = 0;
        const counting = {
          ...from,
          async *list(after?: string) {
            for await (const item of from.list(after)) {
              if (listed === stopAfter) controller.abort();
              listed += 1;
              yield item;
            }
          },
        };
        const first = await replicate({ from: counting, to, signal: controller.signal });
        const second = await replicate({ from: counting, to, after: first.cursor });

        expect(second.complete).toBe(true);
        expect(sorted(to.items())).toEqual(sorted(from.items()));
        expect(first.copied.length + second.copied.length).toBe(from.items().length);
        expect(to.puts).toBe(from.items().length);
        expect(listed <= from.items().length + 1).toBe(true);
      }),
    );
  });

  it('does not copy an item that fails verification, and takes it later once it passes', async () => {
    await fc.assert(
      fc.asyncProperty(items, fc.nat(24), async (left, badIndex) => {
        const from = store(left);
        const all = from.items();
        const bad = all[badIndex % Math.max(all.length, 1)]?.[0];
        const to = store<unknown, unknown>();
        const isBad = (held: unknown): boolean => all.length > 0 && JSON.stringify(held) === JSON.stringify(bad);

        const first = await replicate({ from, to, verify: (held) => Promise.resolve(!isBad(held)) });
        expect(first.rejected.map((held) => JSON.stringify(held))).toEqual(all.length > 0 ? [JSON.stringify(bad)] : []);
        expect(sorted(to.items())).toEqual(sorted(all.filter(([held]) => !isBad(held))));
        // The cursor stops short of the rejected item, so a resumed run meets it again.
        const second = await replicate({ from, to, after: first.cursor, verify: () => Promise.resolve(true) });
        expect(second.copied.length).toBe(all.length > 0 ? 1 : 0);
        expect(sorted(to.items())).toEqual(sorted(all));
      }),
    );
  });

  it('reports an item that is listed but has no value, and copies the rest', async () => {
    const from = store([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]);
    const to = store<string, number>();
    const result = await replicate({ from: { ...from, get: (held) => (held === 'b' ? Promise.resolve(null) : from.get(held)) }, to });
    expect(result.missing).toEqual(['b']);
    expect(result.copied).toEqual(['a', 'c']);
    expect(result.cursor).toBe('1');
  });

  it('keeps what it copied when a store fails, and finishes when run again', async () => {
    await fc.assert(
      fc.asyncProperty(items, fc.nat(30), async (left, failAt) => {
        const from = store(left);
        const to = store<unknown, unknown>();
        let calls = 0;
        const failing = {
          ...to,
          putIfAbsent(held: unknown, value: unknown) {
            calls += 1;
            return calls === failAt + 1 ? Promise.reject(new Error('the connection dropped')) : to.putIfAbsent(held, value);
          },
        };
        const failed = await replicate({ from, to: failing }).then(
          () => false,
          () => true,
        );
        expect(failed).toBe(failAt < from.items().length);
        expect(to.items().length).toBe(Math.min(failAt, from.items().length));
        await replicate({ from, to });
        expect(sorted(to.items())).toEqual(sorted(from.items()));
      }),
    );
  });
});
