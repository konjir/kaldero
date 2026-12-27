/** A fact that is safe to log: a number, a flag, or a fixed word the code chose. Never text a person typed. */
export type LogFact = string | number | boolean | null;

/**
 * The only way this app writes to a log. Logs never contain user data, so an event is a fixed
 * name plus facts about what the code did: counts, codes, durations. Not an error's message,
 * not a record, not a file name. Lint forbids `console` everywhere else.
 */
export function logEvent(event: string, facts: Readonly<Record<string, LogFact>> = {}): void {
  // oxlint-disable-next-line no-console -- the one place that logs
  console.info(JSON.stringify({ event, ...facts }));
}

/** What may be logged about an error: its kind and its code. Its message may quote data, so it is left out. */
export function errorFacts(error: unknown): { name: string; code: string | null } {
  if (!(error instanceof Error)) return { name: typeof error, code: null };
  const code = (error as { code?: unknown }).code;
  return { name: error.name, code: typeof code === 'string' ? code : null };
}
