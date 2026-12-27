import type { ListQuery, OrderBy, SqlDriver } from '@starter/core';
import { listRecords, type TableDefinition } from '@starter/storage-sqlite';
import type { SqlDriverFactory } from './sql-driver.ts';
import { expectPortError, type TestApi } from './test-api.ts';

interface Task {
  id: string;
  title: string;
  priority: number | null;
  done: boolean;
}

const tasks: TableDefinition<Task> = {
  entity: 'task',
  table: 'task',
  key: 'id',
  columns: { id: 'id', title: 'title', priority: 'priority', done: 'is_done' },
  toRow: (task) => ({ id: task.id, title: task.title, priority: task.priority, is_done: Number(task.done) }),
  fromRow: (row) => ({ id: String(row['id']), title: String(row['title']), priority: row['priority'] === null ? null : Number(row['priority']), done: row['is_done'] === 1 }),
};

/** The same records on every run: many ties and nulls, which is where paging goes wrong. */
function sampleTasks(count: number): Task[] {
  let seed = 12_345;
  const pick = <V>(options: readonly V[]): V => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return options[seed % options.length]!;
  };
  return Array.from({ length: count }, (_, index) => ({
    id: `t${String(index).padStart(3, '0')}`,
    title: pick(['', 'a', 'ab', 'b', 'B', 'c%', 'c_']),
    priority: pick([null, 1, 2, 3]),
    done: pick([true, false]),
  }));
}

const rank = (value: unknown): number => (value === null ? 0 : typeof value === 'string' ? 2 : 1);

/** SQLite's order: null first, then numbers, then text by its bytes. */
function compareValues(left: string | number | boolean | null, right: string | number | boolean | null): number {
  if (rank(left) !== rank(right)) return rank(left) - rank(right);
  if (left === right || left === null || right === null) return 0;
  return left < right ? -1 : 1;
}

function sorted(records: readonly Task[], orderBy: readonly OrderBy<Task>[]): Task[] {
  const order = [...orderBy, { field: 'id' as const }];
  return records.toSorted((left, right) => {
    for (const { field, direction } of order) {
      const difference = compareValues(left[field], right[field]);
      if (difference !== 0) return direction === 'desc' ? -difference : difference;
    }
    return 0;
  });
}

async function everyPage(driver: SqlDriver, query: ListQuery<Task>): Promise<Task[]> {
  const all: Task[] = [];
  let after = query.after;
  for (let pages = 0; pages < 1000; pages += 1) {
    const page = await listRecords(driver, tasks, { ...query, after });
    all.push(...page.items);
    if (page.next === null) return all;
    after = page.next;
  }
  throw new Error('Paging did not end.');
}

const ids = (records: readonly Task[]): string[] => records.map((record) => record.id);

const ORDERINGS: readonly (readonly OrderBy<Task>[])[] = [
  [],
  [{ field: 'title' }],
  [{ field: 'title', direction: 'desc' }],
  [{ field: 'priority' }],
  [{ field: 'priority', direction: 'desc' }],
  [{ field: 'done' }, { field: 'priority', direction: 'desc' }, { field: 'title' }],
  [{ field: 'priority', direction: 'desc' }, { field: 'id', direction: 'desc' }],
  [{ field: 'id', direction: 'desc' }],
];

export function listQueryContract(make: SqlDriverFactory, { describe, it, expect }: TestApi): void {
  const records = sampleTasks(60);
  const withTasks = (test: (driver: SqlDriver) => Promise<void>) => async (): Promise<void> => {
    const driver = await make();
    try {
      await driver.exec('create table task (id text primary key, title text not null, priority integer, is_done integer not null) strict');
      await driver.transaction(async (tx) => {
        for (const task of records) await tx.run('insert into task values (?, ?, ?, ?)', [task.id, task.title, task.priority, Number(task.done)]);
      });
      await test(driver);
    } finally {
      await driver.close();
    }
  };

  describe('Storage contract: list queries', () => {
    it(
      'pages through every record once, in order, whatever the order and page size',
      withTasks(async (driver) => {
        for (const orderBy of ORDERINGS) {
          for (const limit of [1, 7, 60, 500]) expect(ids(await everyPage(driver, { orderBy, limit }))).toEqual(ids(sorted(records, orderBy)));
        }
      }),
    );

    it(
      'orders by key when no order is given, and returns 50 records by default',
      withTasks(async (driver) => {
        const page = await listRecords(driver, tasks);
        expect(ids(page.items)).toEqual(ids(records).toSorted().slice(0, 50));
        expect(page.items[0]).toEqual(records.find((record) => record.id === 't000'));
        expect(typeof page.next).toBe('string');
        expect((await listRecords(driver, tasks, { limit: 60 })).next).toBe(null);
      }),
    );

    it(
      'filters by each kind of condition',
      withTasks(async (driver) => {
        const matching = async (where: ListQuery<Task>['where'], expected: (task: Task) => boolean): Promise<void> => {
          expect(ids(await everyPage(driver, { where, limit: 500 }))).toEqual(ids(records.filter(expected)).toSorted());
        };
        await matching({ done: true }, (task) => task.done);
        await matching({ title: 'a' }, (task) => task.title === 'a');
        await matching({ title: '' }, (task) => task.title === '');
        await matching({ priority: null }, (task) => task.priority === null);
        await matching({ priority: { ne: null } }, (task) => task.priority !== null);
        await matching({ priority: { ne: 2 } }, (task) => task.priority !== 2);
        await matching({ priority: { gte: 2, lt: 3 } }, (task) => task.priority === 2);
        await matching({ priority: { in: [1, 3] } }, (task) => task.priority === 1 || task.priority === 3);
        await matching({ priority: { in: [null, 3] } }, (task) => task.priority === null || task.priority === 3);
        await matching({ priority: { in: [] } }, () => false);
        await matching({ title: { startsWith: 'a' } }, (task) => task.title.startsWith('a'));
        await matching({ title: { startsWith: 'B' } }, (task) => task.title === 'B');
        await matching({ title: { startsWith: 'c%' } }, (task) => task.title === 'c%');
        await matching({ title: { startsWith: 'c_' } }, (task) => task.title === 'c_');
        await matching({ done: false, priority: { gt: 1 }, title: { ne: 'b' } }, (task) => !task.done && (task.priority ?? 0) > 1 && task.title !== 'b');
      }),
    );

    it(
      'filters, orders and pages together',
      withTasks(async (driver) => {
        const orderBy: OrderBy<Task>[] = [{ field: 'priority', direction: 'desc' }, { field: 'title' }];
        const expected = sorted(
          records.filter((task) => !task.done),
          orderBy,
        );
        expect(ids(await everyPage(driver, { where: { done: false }, orderBy, limit: 4 }))).toEqual(ids(expected));
      }),
    );

    it(
      'neither repeats nor skips a record when others come and go between pages',
      withTasks(async (driver) => {
        const orderBy: OrderBy<Task>[] = [{ field: 'title' }];
        const expected = sorted(records, orderBy);
        const first = await listRecords(driver, tasks, { orderBy, limit: 10 });
        await driver.run('delete from task where id = ?', [expected[3]?.id ?? '']);
        await driver.run("insert into task values ('new-before', '', null, 0)");
        await driver.run("insert into task values ('new-after', 'zz', null, 0)");
        const rest = await everyPage(driver, { orderBy, limit: 10, after: first.next ?? undefined });
        expect(ids(first.items)).toEqual(ids(expected.slice(0, 10)));
        expect(ids(rest)).toEqual([...ids(expected.slice(10)), 'new-after']);
      }),
    );

    it(
      'refuses a query it cannot answer correctly',
      withTasks(async (driver) => {
        const page = await listRecords(driver, tasks, { orderBy: [{ field: 'title' }], limit: 5 });
        const cursor = page.next ?? undefined;
        await expectPortError(expect, () => listRecords(driver, tasks, { orderBy: [{ field: 'priority' }], after: cursor }), 'invalid');
        await expectPortError(expect, () => listRecords(driver, tasks, { after: 'not a cursor' }), 'invalid');
        await expectPortError(expect, () => listRecords(driver, tasks, { limit: 0 }), 'invalid');
        await expectPortError(expect, () => listRecords(driver, tasks, { limit: 501 }), 'invalid');
        await expectPortError(expect, () => listRecords(driver, tasks, { limit: 1.5 }), 'invalid');
        await expectPortError(expect, () => listRecords(driver, tasks, { orderBy: [{ field: 'title' }, { field: 'title', direction: 'desc' }] }), 'invalid');
        await expectPortError(expect, () => listRecords(driver, tasks, { where: { nope: 1 } as never }), 'invalid');
      }),
    );
  });
}
