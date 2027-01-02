import type { Command } from './harness.ts';

/** A program that was started, which may have ended since. */
export interface ProgramRun {
  readonly id: string;
  /** What `start` was given to remember it by. */
  readonly note: string;
  readonly startedAt: number;
  readonly running: boolean;
  /** Null while it runs, and when nobody was there to see it end. */
  readonly exitCode: number | null;
}

/**
 * Runs programs on this machine. A program goes on when the app that started it closes, and
 * the next one to open finds it again.
 */
export interface Programs {
  /** True when the program can be found on this machine. */
  has(program: string): Promise<boolean>;
  /** Starts a program under an ID that was not used before. Fails as `unavailable` when it isn't installed, and `invalid` when its folder isn't there. */
  start(id: string, command: Command, note: string): Promise<ProgramRun>;
  /** Every program that was started, the newest first. */
  list(): Promise<readonly ProgramRun[]>;
  /** What the program wrote so far, errors included. Empty for an ID that was never started. Its beginning and its end, when it is long. */
  output(id: string): Promise<string>;
  /** Ends the program and whatever it started. Nothing happens when it has ended already. */
  stop(id: string): Promise<void>;
}
