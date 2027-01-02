import { fakeClock, fakeIdGenerator } from '@konjir/adapters-memory';
import { memoryHarness, memoryMachine, memoryPrograms, type MemoryHarness } from '@konjir/kaldero-adapters-memory';
import type { Command, Session, SetupItem } from '@konjir/kaldero-core';
import { startMemoryApp, type MemoryApp } from '../../src/index.ts';

export interface Scene extends MemoryApp {
  readonly claude: MemoryHarness;
  readonly codex: MemoryHarness;
  /** Every command that was started, in order. */
  readonly started: Command[];
}

/** The app on a machine with two harnesses. Codex can't have items whose name begins with "no-". */
export async function scene(): Promise<Scene> {
  const claude = memoryHarness('claude-code');
  const codex = memoryHarness('codex', { cannot: (item: SetupItem) => (item.name.startsWith('no-') ? 'Codex can’t have this.' : null) });
  const started: Command[] = [];
  const behavior = (command: Command) => {
    started.push(command);
    return { output: `session=${command.args[1]}`, exitCode: null };
  };
  const clock = fakeClock(1_800_000_000_000);
  const programs = memoryPrograms(clock, { 'memory-claude-code': behavior, 'memory-codex': behavior });
  const app = await startMemoryApp(undefined, memoryMachine({ clock, ids: fakeIdGenerator('run'), harnesses: [claude, codex], programs }));
  return { ...app, claude, codex, started };
}

export const session = (id: string, more: Partial<Session> = {}): Session => ({
  id,
  title: `Title of ${id}`,
  folder: '/work/app',
  updatedAt: 1_000,
  source: `/home/me/${id}.jsonl`,
  entries: [
    { from: 'person', text: 'Add a login page.\nKeep it small.', at: 1, files: [] },
    { from: 'tool', text: 'Write: login.ts', at: 2, files: ['/work/app/login.ts'] },
    { from: 'agent', text: 'The page is there. The test is next.', at: 3, files: [] },
  ],
  ...more,
});
