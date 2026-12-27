import { describe, expect, it } from 'bun:test';
import { assertUpcasters, missingUpcasters, upcast, type Change, type Versioned } from '../src/index.ts';

const person: Versioned = {
  name: 'person',
  schemaVersion: 3,
  upcasters: {
    1: ({ name, ...rest }) => ({ ...rest, fullName: name }),
    2: (fields) => ({ ...fields, tags: [] }),
  },
};

const change = (overrides: Partial<Change>): Change => ({
  id: 'c1',
  deviceId: 'd1',
  timestamp: 't1',
  schemaVersion: 1,
  entity: 'person',
  entityId: 'p1',
  operation: 'put',
  fields: { name: 'Ada', age: 36 },
  ...overrides,
});

describe('upcast', () => {
  it('brings an old change forward one version at a time', () => {
    expect(upcast(change({}), person)).toEqual(change({ schemaVersion: 3, fields: { fullName: 'Ada', age: 36, tags: [] } }));
    expect(upcast(change({ schemaVersion: 2, fields: { fullName: 'Ada' } }), person)?.fields).toEqual({ fullName: 'Ada', tags: [] });
  });

  it('returns a current change as it is', () => {
    const current = change({ schemaVersion: 3 });
    expect(upcast(current, person)).toBe(current);
  });

  it('moves only the version of a delete', () => {
    expect(upcast(change({ operation: 'delete', fields: {} }), person)).toEqual(change({ operation: 'delete', fields: {}, schemaVersion: 3 }));
  });

  it('does not touch the change it was given', () => {
    const old = change({});
    upcast(old, person);
    expect(old).toEqual(change({}));
  });

  it('holds back a change that is newer than the app', () => {
    expect(upcast(change({ schemaVersion: 4 }), person)).toBeUndefined();
  });
});

describe('a schema bump without an upcaster', () => {
  const bumped: Versioned = { ...person, schemaVersion: 4 };

  it('is reported', () => {
    expect(missingUpcasters(person)).toEqual([]);
    expect(missingUpcasters(bumped)).toEqual([3]);
    expect(missingUpcasters({ name: 'new', schemaVersion: 1, upcasters: {} })).toEqual([]);
  });

  it('fails the check', () => {
    expect(() => assertUpcasters(person)).not.toThrow();
    expect(() => assertUpcasters(bumped)).toThrow('no upcaster from version 3');
    expect(() => upcast(change({}), bumped)).toThrow('no upcaster from version 3');
  });
});
