import type { ChangeLog } from '@starter/core';
import type { Change } from '@starter/sync';
import { collect, type Factory, type TestApi } from './test-api.ts';

function change(id: string, overrides: Partial<Change> = {}): Change {
  return {
    id,
    deviceId: 'device-a',
    timestamp: `0000000000001-0000-${id}`,
    schemaVersion: 1,
    entity: 'thing',
    entityId: `thing-${id}`,
    operation: 'put',
    fields: { name: id },
    ...overrides,
  };
}

async function ids(log: ChangeLog, after?: string): Promise<string[]> {
  return (await collect(log.read(after))).map((logged) => logged.change.id);
}

export function changeLogContract(make: Factory<ChangeLog>, { describe, it, expect }: TestApi): void {
  describe('ChangeLog contract', () => {
    it('is empty to begin with', async () => {
      const log = await make();
      expect(await collect(log.read())).toEqual([]);
      expect(await log.has('missing')).toBe(false);
      await log.append([]);
      expect(await collect(log.read())).toEqual([]);
    });

    it('reads changes in the order they were appended', async () => {
      const log = await make();
      await log.append([change('c'), change('a')]);
      await log.append([change('b')]);
      expect(await ids(log)).toEqual(['c', 'a', 'b']);
      expect(await log.has('a')).toBe(true);
    });

    it('skips a change it already has', async () => {
      const log = await make();
      await log.append([change('a'), change('b')]);
      await log.append([change('b', { fields: { name: 'different' } }), change('c'), change('c')]);
      expect(await ids(log)).toEqual(['a', 'b', 'c']);
      const [, second] = await collect(log.read());
      expect(second?.change.fields).toEqual({ name: 'b' });
    });

    it('resumes from a cursor', async () => {
      const log = await make();
      await log.append([change('a'), change('b'), change('c')]);
      const all = await collect(log.read());
      expect(await ids(log, all[0]?.cursor)).toEqual(['b', 'c']);
      expect(await ids(log, all[2]?.cursor)).toEqual([]);
      await log.append([change('d')]);
      expect(await ids(log, all[2]?.cursor)).toEqual(['d']);
    });

    it('returns a change exactly as it was appended', async () => {
      const log = await make();
      const rich = change('rich', {
        operation: 'put',
        schemaVersion: 7,
        fields: { text: 'naïve — 日本語 🙂', empty: '', zero: 0, no: false, nothing: null, list: [1, [2, 3]], nested: { deep: { deeper: [] } } },
      });
      const removal = change('removal', { operation: 'delete', fields: {} });
      await log.append([rich, removal]);
      expect((await collect(log.read())).map((logged) => logged.change)).toEqual([rich, removal]);
    });
  });
}
