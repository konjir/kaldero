import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { socketSharing } from '../src/index.ts';

const nothing = (): void => undefined;

it('follows a holder in another process, and takes over when that process is killed', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'adapters-node-'));
  const other = fork(new URL('./holder.ts', import.meta.url), [folder]);
  try {
    await once(other, 'message');

    const mine = socketSharing(folder);
    let nowHolds = nothing;
    const holds = new Promise<void>((resolve) => {
      nowHolds = resolve;
    });
    await mine.join(() => {
      nowHolds();
      return () => Promise.resolve('answered here');
    });
    expect(await mine.ask('who')).toEqual({ by: other.pid, request: 'who' });

    // Killed outright: it runs no cleanup, as in a crash. The operating system drops its lock.
    other.kill('SIGKILL');
    await holds;

    const third = socketSharing(folder);
    await third.join(() => () => Promise.reject(new Error('the third never holds')));
    expect(await third.ask('who')).toBe('answered here');
    await third.leave();
    await mine.leave();
  } finally {
    other.kill('SIGKILL');
    await rm(folder, { recursive: true, force: true });
  }
});
