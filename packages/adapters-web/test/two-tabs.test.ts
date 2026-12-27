import { expect, it } from 'vitest';
import { connectWebStorage } from '../src/index.ts';

const soon = (milliseconds: number): Promise<'still waiting'> => new Promise((resolve) => setTimeout(() => resolve('still waiting'), milliseconds));

// Two storage workers on one origin stand in for two tabs: the browser treats them the same.
it('makes a second tab wait for the storage, then gives it the first tab’s data', async () => {
  const name = `test-tabs-${Date.now().toString(36)}`;
  const first = connectWebStorage();
  const second = connectWebStorage();
  try {
    const mine = await first.databases.open(name);
    await mine.exec("create table note (body text); insert into note values ('written by the first tab');");

    const theirs = second.databases.open(name);
    expect(await Promise.race([theirs, soon(300)])).toBe('still waiting');

    // Closing the first tab ends its worker, which releases the storage.
    first.close();
    const opened = await theirs;
    expect(await opened.all('select body from note')).toEqual([{ body: 'written by the first tab' }]);
    await opened.close();
  } finally {
    first.close();
    await second.databases.delete(name).catch(() => undefined);
    second.close();
  }
});
