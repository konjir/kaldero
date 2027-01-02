// The app's own ports in memory. The tests of its features run on these, and a shell that can't
// reach a machine, such as a web page, has a machine with nothing on it.
import type { Clock, IdGenerator } from '@konjir/core';
import type { Harness, Machine } from '@konjir/kaldero-core';
import { memoryNotes } from './notes.ts';
import { memoryPrograms } from './programs.ts';

export { memoryHarness, type MemoryHarness } from './harness.ts';
export { memoryNotes } from './notes.ts';
export { memoryPrograms, type Behavior } from './programs.ts';

/** A machine in memory, with these harnesses on it. */
export const memoryMachine = ({ clock, ids, harnesses = [], programs = memoryPrograms(clock) }: { readonly clock: Clock; readonly ids: IdGenerator; readonly harnesses?: readonly Harness[]; readonly programs?: Machine['programs'] }): Machine => ({ harnesses, programs, notes: memoryNotes(), clock, ids });
