import type { Command, ProgramRun, Programs } from '@konjir/kaldero-core';
import { expectPortError, type Factory, type TestApi } from './test-api.ts';

export interface ProgramsWorld {
  /** Gives the same programs to each caller, as two copies of the app on one machine have them. */
  readonly programs: () => Programs;
  /** A program that prints its input, then the value of the variable SAID, and ends with this code. */
  readonly repeats: (input: string, exitCode: number) => Command;
  /** A program that prints "ready" and then never ends by itself. */
  readonly waits: () => Command;
}

const pause = (): Promise<void> => new Promise((resolve) => void setTimeout(resolve, 20));

async function until<T>(look: () => Promise<T>, good: (found: T) => boolean): Promise<T> {
  for (let tries = 0; ; tries += 1) {
    const found = await look();
    if (good(found) || tries > 500) return found;
    await pause();
  }
}

const only = async (programs: Programs, id: string): Promise<ProgramRun | undefined> => (await programs.list()).find((run) => run.id === id);

export function programsContract(make: Factory<ProgramsWorld>, { describe, it, expect }: TestApi): void {

  describe('Programs contract', () => {
    it('runs a program with its input and variables, and keeps what it printed and how it ended', async () => {
      const world = await make();
      const programs = world.programs();
      const command = world.repeats('--not a flag\nline two\n', 3);
      const started = await programs.start('run-1', { ...command, env: { SAID: 'héllo' } }, 'a note');
      expect([started.id, started.note, started.startedAt > 0]).toEqual(['run-1', 'a note', true]);
      const ended = await until(() => only(programs, 'run-1'), (run) => run?.running === false && run.exitCode !== null);
      expect([ended?.note, ended?.running, ended?.exitCode]).toEqual(['a note', false, 3]);
      expect(await programs.output('run-1')).toBe('--not a flag\nline two\nhéllo');
    });

    it('stops a program that another copy of the app started, and leaves one that has ended', async () => {
      const world = await make();
      const [first, second] = [world.programs(), world.programs()];
      await first.start('run-1', world.waits(), 'waits');
      await until(() => second.output('run-1'), (text) => text.includes('ready'));
      expect((await only(second, 'run-1'))?.running).toBe(true);
      await second.stop('run-1');
      expect((await only(first, 'run-1'))?.running).toBe(false);
      await second.stop('run-1');
      await second.stop('never-started');
    });

    it('lists the newest first, and has nothing for an ID never started', async () => {
      const world = await make();
      const programs = world.programs();
      expect(await programs.list()).toEqual([]);
      expect(await programs.output('run-1')).toBe('');
      await programs.start('run-1', world.repeats('', 0), '');
      await pause();
      await programs.start('run-2', world.repeats('', 0), '');
      expect((await programs.list()).map((run) => run.id)).toEqual(['run-2', 'run-1']);
    });

    it('says when a program or its folder is not there, and refuses an ID used before', async () => {
      const world = await make();
      const programs = world.programs();
      const command = world.repeats('', 0);
      expect([await programs.has(command.program), await programs.has('no-such-program-here')]).toEqual([true, false]);
      await expectPortError(expect, () => programs.start('run-1', { ...command, program: 'no-such-program-here' }, ''), 'unavailable');
      await expectPortError(expect, () => programs.start('run-1', { ...command, folder: '/no/such/folder' }, ''), 'invalid');
      expect(await programs.list()).toEqual([]);
      await programs.start('run-1', command, '');
      await expectPortError(expect, () => programs.start('run-1', command, ''), 'invalid');
      await expectPortError(expect, () => programs.start('../run', command, ''), 'invalid');
    });
  });
}
