import { PortError } from '../ports/errors.ts';

// Plain data is what crosses every boundary in the app: what JSON holds, and besides that
// bytes and `undefined`. Some channels carry all of it as it is. For those that carry only
// text, or text and buffers, this splits plain data into JSON and the byte arrays that were
// in it, and puts it together again on the other side. Unlike a runtime's own serializer, the
// result reads the same in every runtime and version.

const MARK = '~';

type Marked = { [MARK]: 'bytes'; at: number } | { [MARK]: 'undefined' };

/** Plain data as JSON, with each byte array taken out and listed beside it. */
export function toWire(value: unknown): { json: string; bytes: Uint8Array[] } {
  const bytes: Uint8Array[] = [];
  const json = JSON.stringify(value, function (this: Record<string, unknown>, key, converted: unknown): unknown {
    // Read from the parent, because a Node Buffer turns itself into a list of numbers first.
    const item = this[key];
    if (item === undefined) return { [MARK]: 'undefined' } satisfies Marked;
    if (item instanceof Uint8Array) return { [MARK]: 'bytes', at: bytes.push(item) - 1 } satisfies Marked;
    if (typeof item === 'object' && item !== null && Object.hasOwn(item, MARK)) throw new PortError('invalid', `Data that crosses a boundary can’t have a field named "${MARK}".`);
    return converted;
  });
  return { json, bytes };
}

/** The plain data that `toWire` took apart. */
export function fromWire(json: string, bytes: readonly Uint8Array[]): unknown {
  return JSON.parse(json, (_key, item: unknown): unknown => {
    if (typeof item !== 'object' || item === null || !Object.hasOwn(item, MARK)) return item;
    const marked = item as Marked;
    return marked[MARK] === 'bytes' ? bytes[marked.at] : undefined;
  });
}
