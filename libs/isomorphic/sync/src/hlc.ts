import type { HlcTimestamp } from './change.ts';

/**
 * A hybrid logical clock: wall time when the wall clock behaves, and a counter when it doesn't.
 * Its timestamps always increase on one device, and after `receive` they are later than
 * anything the device has seen. So a change made after seeing another change sorts after it,
 * even if this device's clock is behind.
 *
 * A clock that is far ahead still wins "latest wins" until real time catches up. Nothing can
 * tell an honest late edit from a wrong clock, so the engine promises agreement, not fairness.
 */
export interface Hlc {
  /** A timestamp later than every one this clock has issued or received. */
  now(): HlcTimestamp;
  /** Tells the clock about a timestamp from elsewhere. */
  receive(timestamp: HlcTimestamp): void;
}

const MILLISECONDS = 15;
const COUNTER = 5;
const COUNTER_LIMIT = 10 ** COUNTER;

/** `001800000000000-00000`: fixed width, so that comparing the strings compares the times. */
export function formatHlc(milliseconds: number, counter: number): HlcTimestamp {
  return `${String(milliseconds).padStart(MILLISECONDS, '0')}-${String(counter).padStart(COUNTER, '0')}`;
}

const HLC = new RegExp(`^\\d{${MILLISECONDS}}-\\d{${COUNTER}}$`);

export function isHlcTimestamp(value: unknown): value is HlcTimestamp {
  return typeof value === 'string' && HLC.test(value);
}

/** `last` is the latest timestamp the device already holds, so that a restart never goes back in time. */
export function createHlc(clock: { now(): number }, last?: HlcTimestamp): Hlc {
  let milliseconds = 0;
  let counter = 0;
  const advanceTo = (timestamp: HlcTimestamp): void => {
    if (!isHlcTimestamp(timestamp) || timestamp <= formatHlc(milliseconds, counter)) return;
    milliseconds = Number(timestamp.slice(0, MILLISECONDS));
    counter = Number(timestamp.slice(MILLISECONDS + 1));
  };
  if (last !== undefined) advanceTo(last);
  return {
    now() {
      const wall = Math.max(0, Math.floor(clock.now()));
      if (wall > milliseconds) {
        milliseconds = wall;
        counter = 0;
      } else if (counter + 1 < COUNTER_LIMIT) counter += 1;
      else {
        milliseconds += 1;
        counter = 0;
      }
      return formatHlc(milliseconds, counter);
    },
    receive: advanceTo,
  };
}
