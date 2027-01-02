// This machine: the harnesses on it, the programs they are, and Kaldero's notes about it.
import type { Clock, IdGenerator } from '@konjir/core';
import type { Harness, Machine } from '@konjir/kaldero-core';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { claudeCode } from './claude-code.ts';
import { codex } from './codex.ts';
import { copilot } from './copilot.ts';
import { personsEnvironment } from './environment.ts';
import type { Person } from './json-harness.ts';
import { fileNotes } from './notes.ts';
import { opencode } from './opencode.ts';
import { processPrograms } from './programs.ts';

export { claudeCode, codex, copilot, fileNotes, opencode, personsEnvironment, processPrograms };
export type { Person };

/** Every harness, for one person on this machine. */
export const harnessesOf = (person: Person): readonly Harness[] => [claudeCode(person), codex(person), copilot(person), opencode(person)];

/**
 * All the app needs from this machine. `folder` is the app's own data folder, where what it
 * keeps about the machine goes beside the data.
 */
export async function thisMachine(folder: string, { clock, ids }: { readonly clock: Clock; readonly ids: IdGenerator }): Promise<Machine> {
  const env = await personsEnvironment();
  return {
    harnesses: harnessesOf({ home: env['HOME'] ?? homedir(), env }),
    programs: processPrograms(join(folder, 'machine', 'runs'), () => Promise.resolve(env)),
    notes: fileNotes(join(folder, 'machine', 'notes')),
    clock,
    ids,
  };
}
