import type { z } from './zod.ts';

/**
 * Reads a program's settings, once, as it starts: from its environment, or from anything else
 * that gives text by name. The schema says what there must be. When something is missing or
 * wrong the program should not start, so this throws, and the message names every setting at
 * fault and never a value, which may be a secret.
 */
export function readConfig<Config>(schema: z.ZodType<Config>, source: Readonly<Record<string, string | undefined>>): Config {
  const read = schema.safeParse(source);
  if (read.success) return read.data;
  const faults = read.error.issues.map((issue) => `${issue.path.join('.')} (${source[String(issue.path[0])] === undefined ? 'missing' : 'not valid'})`);
  throw new Error(`These settings are missing or not valid: ${[...new Set(faults)].join(', ')}.`);
}
