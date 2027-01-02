import type { SessionEntry, SessionSummary } from '@konjir/kaldero-core';
import { asObject, asText, newestFirst } from './files.ts';

/** How far into a session to look for its first words. What comes before them is the harness's own text. */
export const SUMMARY_BYTES = 8_000_000;
const AT_ONCE = 12;
const TITLE_LENGTH = 120;

export const titleOf = (text: string): string => {
  const line = text.trim().split('\n', 1)[0]?.trim() ?? '';
  return line.length <= TITLE_LENGTH ? line : `${line.slice(0, TITLE_LENGTH).trimEnd()}…`;
};

/** A time as milliseconds, from the text a harness writes. */
export function timeOf(value: unknown): number | null {
  const time = typeof value === 'string' ? Date.parse(value) : typeof value === 'number' ? value : Number.NaN;
  return Number.isFinite(time) ? time : null;
}

/** What a harness adds to a person's words comes in tags of its own, or is the project's instructions. */
export const isAdded = (text: string): boolean => /^\s*(<[a-z][a-z_-]*[\s>]|# AGENTS\.md instructions|Caveat: The messages below)/i.test(text);

type Summary = Omit<SessionSummary, 'updatedAt'>;
/** What was read of a file, which holds until the file is written to again. */
const known = new Map<string, { readonly updatedAt: number; readonly bytes: number; readonly summary: Summary | null }>();

/**
 * The newest sessions among files that hold one each. `read` gives null for a file that holds
 * none worth showing. Only as many files are read as it takes, and each only once per change.
 */
export async function newestSessions(paths: readonly string[], limit: number, read: (path: string) => Promise<Summary | null>): Promise<SessionSummary[]> {
  const files = await newestFirst(paths);
  const found: SessionSummary[] = [];
  for (let from = 0; from < files.length && found.length < limit; from += AT_ONCE) {
    const batch = await Promise.all(
      files.slice(from, from + AT_ONCE).map(async ({ path, updatedAt, bytes }) => {
        const before = known.get(path);
        // One file that can't be read must not hide the others.
        const summary = before?.updatedAt === updatedAt && before.bytes === bytes ? before.summary : await read(path).catch(() => null);
        known.set(path, { updatedAt, bytes, summary });
        return summary === null ? null : { ...summary, updatedAt };
      }),
    );
    found.push(...batch.filter((each) => each !== null));
  }
  return found.slice(0, limit);
}

const TELLING = ['command', 'cmd', 'file_path', 'filePath', 'path', 'notebook_path', 'pattern', 'query', 'url', 'description', 'prompt'];
const WRITES = /^(write|edit|multiedit|notebookedit|create|str_replace|str_replace_editor|insert|apply_patch)$/i;
const PATCHED = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm;

/** One use of a tool, in a line, with the files it set out to write. Every harness names its tools' fields much alike. */
export function toolEntry(name: string, input: unknown, at: number | null): SessionEntry {
  const fields = asObject(input);
  const raw = fields === null ? (asText(input) ?? '') : '';
  const said = fields === null ? raw : TELLING.map((key) => (Array.isArray(fields[key]) ? fields[key].join(' ') : asText(fields[key]))).find((value) => value !== null && value !== undefined && value !== '');
  const written = fields !== null && WRITES.test(name) ? [fields['file_path'], fields['filePath'], fields['path'], fields['notebook_path']].map(asText).filter((path) => path !== null) : [];
  const patch = fields === null ? raw : Object.values(fields).flat().filter((value) => typeof value === 'string').join('\n');
  const patched = [...patch.matchAll(PATCHED)].map((match) => match[1]?.trim() ?? '');
  return { from: 'tool', text: said === undefined || said === null || said === '' ? name : `${name}: ${titleOf(said)}`, at, files: [...new Set([...written, ...patched])] };
}

export const words = (from: 'person' | 'agent', text: string, at: number | null): SessionEntry => ({ from, text, at, files: [] });
