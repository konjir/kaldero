import type { Harness, HarnessId } from '../../ports/harness.ts';
import { canonical, idOf, type SetupEntry, type SetupItem, type SetupKind } from './setup-item.ts';

/** What Kaldero wrote in each harness on this machine: the item's canonical text, by harness and ID. */
export type Written = Readonly<Record<string, string>>;

export const writtenKey = (harness: HarnessId, id: string): string => `${harness} ${id}`;

/**
 * How one item stands in one harness:
 * - `same`: the harness has it as it is here.
 * - `add`, `update`, `remove`: applying will do that.
 * - `changed`: someone changed or removed it in the harness, or it was there first. Kaldero asks.
 * - `unsupported`: the harness can't have it, and `why` says why.
 * - `theirs`: only the harness has it. Kaldero leaves it, and can take it in.
 */
export type Standing = 'same' | 'add' | 'update' | 'remove' | 'changed' | 'unsupported' | 'theirs';

export interface PlanStep {
  readonly harness: HarnessId;
  readonly id: string;
  readonly kind: SetupKind;
  readonly name: string;
  readonly standing: Standing;
  /** For a person. Null when the standing says it all. */
  readonly why: string | null;
}

/** An item and the harnesses it is off for. */
export interface Wanted {
  readonly item: SetupItem;
  readonly off: readonly HarnessId[];
}

const theirs = (entry: SetupEntry): string | null => {
  if (entry.item === null) return entry.why;
  return entry.only.length === 0 ? null : `Only this harness knows these of its settings: ${entry.only.join(', ')}.`;
};

/** Compares what is wanted with what a harness has. It reads only what it is given, and changes nothing. */
export function planFor(harness: Pick<Harness, 'id' | 'cannot'>, wanted: readonly Wanted[], entries: readonly SetupEntry[], written: Written): PlanStep[] {
  const has = new Map(entries.map((entry) => [idOf(entry.kind, entry.name), entry]));
  const here = new Map(wanted.filter(({ off }) => !off.includes(harness.id)).map(({ item }) => [idOf(item.kind, item.name), item]));
  const step = (id: string, { kind, name }: { kind: SetupKind; name: string }, standing: Standing, why: string | null = null): PlanStep => ({ harness: harness.id, id, kind, name, standing, why });

  const steps = [...here].map(([id, item]): PlanStep => {
    const entry = has.get(id);
    const before = written[writtenKey(harness.id, id)];
    const why = harness.cannot(item);
    if (entry === undefined) {
      if (why !== null) return step(id, item, 'unsupported', why);
      return before === undefined ? step(id, item, 'add') : step(id, item, 'changed', 'It was removed in the harness.');
    }
    const now = entry.item === null ? null : canonical(entry.item);
    if (now === canonical(item)) return step(id, item, 'same');
    // What Kaldero wrote and nobody touched is Kaldero's to replace, or to take back when the new form can't be had.
    if (now !== null && now === before) return why === null ? step(id, item, 'update') : step(id, item, 'remove', why);
    if (why !== null) return step(id, item, 'unsupported', why);
    return step(id, item, 'changed', entry.item === null ? entry.why : before === undefined ? 'The harness had one of its own by this name.' : 'It was changed in the harness.');
  });

  for (const [id, entry] of has) {
    if (here.has(id)) continue;
    const mine = entry.item !== null && canonical(entry.item) === written[writtenKey(harness.id, id)];
    steps.push(step(id, entry, mine ? 'remove' : 'theirs', mine ? null : theirs(entry)));
  }
  return steps;
}
