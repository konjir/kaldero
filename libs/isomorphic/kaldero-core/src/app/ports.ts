import type { Clock, IdGenerator, SpaceSessions, StorageInfo } from '@konjir/core';
import type { Harness } from '../ports/harness.ts';
import type { MachineNotes } from '../ports/machine-notes.ts';
import type { Programs } from '../ports/programs.ts';

/** What the app needs from the machine it runs on, besides a place for its data. */
export interface Machine {
  /** The harnesses it can look at and run. None where the app can't reach the machine, as in a browser. */
  readonly harnesses: readonly Harness[];
  readonly programs: Programs;
  readonly notes: MachineNotes;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * Everything the app's methods need from outside. Each shell's composition root supplies all
 * of it, and is the only place that chooses the adapters. The device a shell starts has the first
 * two below. A method says which of these it needs in the type of its first parameter, so add a
 * port here when a method first needs it.
 */
export interface AppPorts extends Machine {
  /** The spaces on this device. */
  readonly sessions: SpaceSessions;
  /** Whether the platform will keep the data, and how much room there is. */
  readonly storageInfo: StorageInfo;
}
