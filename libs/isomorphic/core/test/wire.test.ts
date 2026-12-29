import { describe, expect, it } from 'bun:test';
import { fromText, fromWire, PortError, toText, toWire } from '../src/index.ts';

const there = (value: unknown): unknown => {
  const { json, bytes } = toWire(value);
  // Only text and copies of the bytes reach the other side.
  return fromWire(`${json}`, bytes.map((each) => Uint8Array.from(each)));
};

describe('plain data over a channel that carries text and bytes', () => {
  it('arrives as it left: what JSON holds, bytes and undefined', () => {
    const value = { text: 'héllo "quoted"', count: 1.5, yes: true, none: null, list: [1, [2, { deep: 'x' }]], empty: {}, file: Uint8Array.of(0, 255, 7) };
    expect(there(value)).toEqual(value);
    expect(there([Uint8Array.of(1), 'between', Uint8Array.of(), Uint8Array.of(2, 3)])).toEqual([Uint8Array.of(1), 'between', Uint8Array.of(), Uint8Array.of(2, 3)]);
    for (const simple of ['text', 0, false, null, [], {}]) expect(there(simple)).toEqual(simple);
    expect(there(Uint8Array.of(9)) instanceof Uint8Array).toBe(true);
  });

  it('keeps undefined, alone and in its place in a list', () => {
    expect(there(undefined)).toBe(undefined);
    const list = there([undefined, 'second', undefined]) as unknown[];
    expect([list.length, list[0], list[1], list[2]]).toEqual([3, undefined, 'second', undefined]);
    expect((there({ ok: true, value: undefined }) as { value?: unknown }).value).toBe(undefined);
  });

  it('carries a buffer that is a view of a larger one as its own bytes only', () => {
    const view = new Uint8Array(Uint8Array.of(1, 2, 3, 4, 5).buffer, 1, 3);
    expect(Array.from(there({ view }) === null ? [] : (there({ view }) as { view: Uint8Array }).view)).toEqual([2, 3, 4]);
  });

  it('refuses data that uses the one field name it keeps for itself', () => {
    for (const bad of [{ '~': 'bytes', at: 0 }, { nested: [{ '~': 'undefined' }] }]) {
      let thrown: unknown;
      try {
        toWire(bad);
      } catch (error) {
        thrown = error;
      }
      expect(thrown instanceof PortError && thrown.code).toBe('invalid');
    }
  });

  it('gives nothing for a mark it does not know or bytes that are not there', () => {
    expect(fromWire('{"a":{"~":"bytes","at":3},"b":{"~":"other"}}', [])).toEqual({});
  });
});

describe('plain data over a channel that carries only text', () => {
  it('arrives as it left: what JSON holds, bytes and undefined', () => {
    const every = Uint8Array.from({ length: 256 }, (_, index) => index);
    const value = { text: 'héllo "quoted"', count: 1.5, yes: true, none: null, list: [1, [2, { deep: 'x' }]], empty: {}, file: every, none2: undefined, blank: Uint8Array.of() };
    const back = fromText(toText(value)) as typeof value;
    expect(back).toEqual(value);
    expect(back.file instanceof Uint8Array).toBe(true);
    const list = fromText(toText([undefined, 'second'])) as unknown[];
    expect([list.length, list[0], list[1]]).toEqual([2, undefined, 'second']);
    expect(fromText(toText(undefined))).toBe(undefined);
    const large = Uint8Array.from({ length: 100_000 }, (_, index) => index % 251);
    expect(fromText(toText(large))).toEqual(large);
  });

  it('is plain JSON when there are no bytes and nothing undefined, so anything can write it', () => {
    const value = { jsonrpc: '2.0', id: 1, method: 'notes.create', params: { title: 'Milk', done: false } };
    expect(toText(value)).toBe(JSON.stringify(value));
    expect(fromText('{"jsonrpc":"2.0","id":1,"method":"notes.list"}')).toEqual({ jsonrpc: '2.0', id: 1, method: 'notes.list' });
    expect(toText({ file: Uint8Array.of(1, 2, 3) })).toBe('{"file":{"~":"bytes","base64":"AQID"}}');
  });

  it('refuses text that is not JSON, bytes that are not base64 and data that uses its own field name', () => {
    for (const action of [() => fromText('not json'), () => fromText(''), () => fromText('{"a":{"~":"bytes","base64":"***"}}'), () => toText({ '~': 'bytes' })]) {
      let thrown: unknown;
      try {
        action();
      } catch (error) {
        thrown = error;
      }
      expect(thrown instanceof PortError && thrown.code).toBe('invalid');
    }
    expect(fromText('{"a":{"~":"other"},"b":{"~":"bytes"}}')).toEqual({});
  });
});
