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

const CHUNK = 0x8000;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  // In pieces, because a call takes only so many arguments.
  for (let at = 0; at < bytes.length; at += CHUNK) binary += String.fromCodePoint(...bytes.subarray(at, at + CHUNK));
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    throw new PortError('invalid', 'The bytes in a message were not base64.');
  }
  return Uint8Array.from(binary, (character) => character.codePointAt(0) ?? 0);
}

type MarkedText = { [MARK]: 'bytes'; base64: string } | { [MARK]: 'undefined' };

/**
 * Plain data as one text, for a channel that carries nothing else: the body of an HTTP
 * request. It is JSON, and plain JSON for data that holds no bytes and no `undefined`.
 * Bytes are written as `{ "~": "bytes", "base64": "…" }`.
 */
export function toText(value: unknown): string {
  return JSON.stringify(value, function (this: Record<string, unknown>, key, converted: unknown): unknown {
    const item = this[key];
    if (item === undefined) return { [MARK]: 'undefined' } satisfies MarkedText;
    if (item instanceof Uint8Array) return { [MARK]: 'bytes', base64: toBase64(item) } satisfies MarkedText;
    if (typeof item === 'object' && item !== null && Object.hasOwn(item, MARK)) throw new PortError('invalid', `Data that crosses a boundary can’t have a field named "${MARK}".`);
    return converted;
  });
}

/** The plain data that `toText` wrote. Text that is not JSON is refused with a `PortError` (`invalid`). */
export function fromText(text: string): unknown {
  try {
    return JSON.parse(text, (_key, item: unknown): unknown => {
      if (typeof item !== 'object' || item === null || !Object.hasOwn(item, MARK)) return item;
      const marked = item as Partial<MarkedText>;
      if (marked[MARK] === 'bytes' && 'base64' in marked && typeof marked.base64 === 'string') return fromBase64(marked.base64);
      return undefined;
    });
  } catch (error) {
    if (error instanceof PortError) throw error;
    throw new PortError('invalid', 'The message was not JSON.');
  }
}
