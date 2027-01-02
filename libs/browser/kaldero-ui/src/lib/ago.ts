const STEPS: readonly (readonly [Intl.RelativeTimeFormatUnit, number])[] = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];
const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

/** How long ago something was, in words. */
export function ago(time: number, now: number = Date.now()): string {
  const passed = Math.max(0, now - time);
  const step = STEPS.find(([, size]) => passed >= size);
  return step === undefined ? 'just now' : format.format(-Math.floor(passed / step[1]), step[0]);
}
