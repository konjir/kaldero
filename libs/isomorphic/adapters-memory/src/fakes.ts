import type { Clock, IdGenerator } from '@starter/core';

export interface FakeClock extends Clock {
  /** Sets the time. Backwards is allowed, since real clocks do it too. */
  set(now: number): void;
  advance(milliseconds: number): void;
}

/** A clock that moves only when a test moves it. */
export function fakeClock(start = 0): FakeClock {
  let now = start;
  return {
    now: () => now,
    set: (value) => {
      now = value;
    },
    advance: (milliseconds) => {
      now += milliseconds;
    },
  };
}

/** IDs that are the same on every run: `prefix-1`, `prefix-2`… Give each simulated device its own prefix. */
export function fakeIdGenerator(prefix = 'id'): IdGenerator {
  let count = 0;
  return {
    next: () => {
      count += 1;
      return `${prefix}-${count}`;
    },
  };
}
