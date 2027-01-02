import { PortError, type Clock } from '@konjir/core';
import type { Command, ProgramRun, Programs } from '@konjir/kaldero-core';

/** What a program does when it is started: what it prints, and how it ends. With null it goes on until it is stopped. */
export type Behavior = (command: Command) => { readonly output: string; readonly exitCode: number | null };

/** Programs that are only remembered. The ones that can be run are those named in `behaviors`, and none when it is left out. */
export function memoryPrograms(clock: Clock, behaviors: Readonly<Record<string, Behavior>> = {}): Programs {
  const runs = new Map<string, ProgramRun & { readonly output: string }>();
  return {
    has: (program) => Promise.resolve(Object.hasOwn(behaviors, program)),
    async start(id, command, note) {
      if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(id) || runs.has(id)) throw new PortError('invalid', 'This ID can’t be used for a run.');
      const behavior = Object.hasOwn(behaviors, command.program) ? behaviors[command.program] : undefined;
      if (behavior === undefined) throw new PortError('unavailable', `${command.program} is not installed on this machine, or is not on the PATH.`);
      if (command.folder.startsWith('/no/')) throw new PortError('invalid', 'That folder is not on this machine. Give its whole path.');
      const { output, exitCode } = behavior(command);
      const run = { id, note, startedAt: clock.now(), running: exitCode === null, exitCode };
      runs.set(id, { ...run, output });
      return run;
    },
    list: () => Promise.resolve([...runs.values()].toReversed().map(({ output: _output, ...run }) => run)),
    output: (id) => Promise.resolve(runs.get(id)?.output ?? ''),
    async stop(id) {
      const run = runs.get(id);
      if (run !== undefined) runs.set(id, { ...run, running: false });
    },
  };
}
