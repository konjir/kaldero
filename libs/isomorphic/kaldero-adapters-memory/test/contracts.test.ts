import { harnessContract, machineNotesContract, programsContract } from '@konjir/kaldero-contracts';
import { describe, expect, it } from 'bun:test';
import { memoryHarness, memoryNotes, memoryPrograms } from '../src/index.ts';

const runner = { describe, it, expect };
let now = 1_800_000_000_000;
const clock = { now: () => (now += 1) };

machineNotesContract(memoryNotes, runner);

programsContract(() => {
  const programs = memoryPrograms(clock, {
    repeats: ({ args, input, env }) => ({ output: `${input}${env['SAID'] ?? ''}`, exitCode: Number(args[0]) }),
    waits: () => ({ output: 'ready\n', exitCode: null }),
  });
  const command = { folder: '/work', env: {} };
  return { programs: () => programs, repeats: (input, exitCode) => ({ ...command, program: 'repeats', args: [String(exitCode)], input }), waits: () => ({ ...command, program: 'waits', args: [], input: '' }) };
}, runner);

harnessContract(() => {
  const harness = memoryHarness('codex');
  const session = { id: 'one', folder: '/work', asked: 'Make it', wrote: '/work/made.txt', answered: 'Made.' };
  harness.add({
    id: session.id,
    title: session.asked,
    folder: session.folder,
    updatedAt: now,
    source: 'memory',
    entries: [
      { from: 'person', text: session.asked, at: now, files: [] },
      { from: 'tool', text: 'write', at: now, files: [session.wrote] },
      { from: 'agent', text: session.answered, at: now, files: [] },
    ],
  });
  return { harness, session, unused: memoryHarness('codex') };
}, runner);
