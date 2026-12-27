import { errorFacts, logEvent } from '@starter/core';

export interface Problem {
  readonly id: number;
  readonly message: string;
}

/** The failures the person has not dismissed yet. The shell shows them above the screen. */
export const problems = $state<Problem[]>([]);
let lastId = 0;

/**
 * What to tell the person. An error with a code is one of the app's own, and its message was
 * written to be read. Anything else is a bug, and its message would mean nothing to them.
 */
export function explain(error: unknown): string {
  const known = error instanceof Error && typeof (error as { code?: unknown }).code === 'string';
  return known ? error.message : 'Something went wrong. Try again, and restart the app if it keeps happening.';
}

/** Shows a failure and logs that it happened. The log gets the kind of error only, never its message. */
export function report(error: unknown): void {
  logEvent('ui.error', errorFacts(error));
  lastId += 1;
  problems.push({ id: lastId, message: explain(error) });
  // A failure that repeats must not bury the screen.
  if (problems.length > 3) problems.shift();
}

const failed = (event: ErrorEvent): void => report(event.error);
const rejected = (event: PromiseRejectionEvent): void => report(event.reason);

/** Failures that nothing else caught still reach the person: none is silent. Returns the function that stops it. */
export function reportUncaught(): () => void {
  addEventListener('error', failed);
  addEventListener('unhandledrejection', rejected);
  return () => {
    removeEventListener('error', failed);
    removeEventListener('unhandledrejection', rejected);
  };
}

export function dismiss(id: number): void {
  const index = problems.findIndex((problem) => problem.id === id);
  if (index !== -1) problems.splice(index, 1);
}
