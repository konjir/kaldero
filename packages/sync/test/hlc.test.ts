import { describe, expect, it } from 'bun:test';
import * as fc from 'fast-check';
import { createHlc, formatHlc, isHlcTimestamp } from '../src/index.ts';

describe('hybrid logical clock', () => {
  it('always moves forward, whatever the wall clock does and whatever it is told', () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(fc.record({ wall: fc.integer({ min: -10, max: 2_000_000_000_000 }) }), fc.record({ seen: fc.tuple(fc.nat(2_000_000_000_000), fc.nat(99_999)) })), { minLength: 1, maxLength: 60 }), (events) => {
        let wall = 0;
        const clock = createHlc({ now: () => wall });
        let last = '';
        for (const event of events) {
          if ('seen' in event) {
            const seen = formatHlc(...event.seen);
            clock.receive(seen);
            const next = clock.now();
            // Later than anything it has seen from elsewhere, so an edit made after seeing a change sorts after it.
            expect(next > seen).toBe(true);
            expect(next > last).toBe(true);
            last = next;
          } else {
            wall = event.wall;
            const next = clock.now();
            expect(isHlcTimestamp(next)).toBe(true);
            expect(next > last).toBe(true);
            if (wall >= 0) expect(next >= formatHlc(wall, 0)).toBe(true);
            last = next;
          }
        }
      }),
    );
  });

  it('formats timestamps so that comparing the text compares the time', () => {
    fc.assert(
      fc.property(fc.tuple(fc.nat(2_000_000_000_000), fc.nat(99_999)), fc.tuple(fc.nat(2_000_000_000_000), fc.nat(99_999)), (left, right) => {
        const numerically = left[0] - right[0] || left[1] - right[1];
        const textually = formatHlc(...left) < formatHlc(...right) ? -1 : formatHlc(...left) > formatHlc(...right) ? 1 : 0;
        expect(textually).toBe(Math.sign(numerically));
      }),
    );
  });

  it('carries on from the latest timestamp a device already holds, and survives a full counter', () => {
    const restarted = createHlc({ now: () => 1000 }, formatHlc(5000, 7));
    expect(restarted.now()).toBe(formatHlc(5000, 8));
    const full = createHlc({ now: () => 0 }, formatHlc(5000, 99_999));
    expect(full.now()).toBe(formatHlc(5001, 0));
  });

  it('ignores what is not a timestamp', () => {
    const clock = createHlc({ now: () => 10 });
    clock.receive('9999999999999999999999');
    clock.receive('not a timestamp');
    expect(clock.now()).toBe(formatHlc(10, 0));
    expect(isHlcTimestamp('001800000000000-00000')).toBe(true);
    expect(isHlcTimestamp('1800000000000-0')).toBe(false);
  });
});
