import type { Harness, SessionEntry } from '@konjir/kaldero-core';
import { basename, join } from 'node:path';
import { asList, asObject, asText, jsonLines, lastLines, namesIn, newestFirst, parseObject } from './files.ts';
import { jsonSetup, type Person } from './json-harness.ts';
import { isAdded, newestSessions, SUMMARY_BYTES, timeOf, titleOf, toolEntry, words } from './transcripts.ts';

const NAME = 'Claude Code';
const MODES = { read: 'default', edit: 'acceptEdits', full: 'bypassPermissions' } as const;
/** Titles are written again and again as a session goes on, so the last is near the end. */
const TITLE_BYTES = 256_000;

type Row = Record<string, unknown>;

/** What a person said in this row, or null when it holds something else: a tool's result, or words Claude Code added. */
function said(row: Row): string | null {
  if (row['type'] !== 'user' || row['isMeta'] === true || row['isSidechain'] === true || row['isCompactSummary'] === true) return null;
  const content = asObject(row['message'])?.['content'];
  const blocks = typeof content === 'string' ? [content] : asList(content).map((block) => (asObject(block)?.['type'] === 'text' ? asText(asObject(block)?.['text']) : null));
  const text = blocks.filter((block) => block !== null && !isAdded(block)).join('\n\n').trim();
  return text === '' ? null : text;
}

/** Claude Code answers for the agent when a session is gone on with after an unanswered turn. */
const isFiller = (row: Row): boolean => asObject(row['message'])?.['model'] === '<synthetic>' && JSON.stringify(row['message']).includes('"No response requested."');

function entriesOf(row: Row): SessionEntry[] {
  const at = timeOf(row['timestamp']);
  const person = said(row);
  if (person !== null) return [words('person', person, at)];
  if (row['type'] !== 'assistant' || row['isSidechain'] === true || isFiller(row)) return [];
  return asList(asObject(row['message'])?.['content']).flatMap((each): SessionEntry[] => {
    const block = asObject(each);
    const text = asText(block?.['text']);
    if (block?.['type'] === 'text' && text !== null && text.trim() !== '') return [words('agent', text, at)];
    return block?.['type'] === 'tool_use' ? [toolEntry(asText(block['name']) ?? 'tool', block['input'], at)] : [];
  });
}

/** The name the person gave the session, or else the one Claude Code made up for it. */
async function namedIn(path: string): Promise<string | null> {
  const rows = (await lastLines(path, TITLE_BYTES)).filter((line) => /"(custom|ai)-title"/.test(line)).map(parseObject);
  const last = (type: string, field: string): string | null => asText(rows.findLast((row) => row?.['type'] === type)?.[field]);
  return last('custom-title', 'customTitle') ?? last('ai-title', 'aiTitle');
}

async function summaryOf(path: string) {
  let folder: string | null = null;
  let first: string | null = null;
  for await (const row of jsonLines(path, { most: SUMMARY_BYTES })) {
    folder ??= asText(row['cwd']);
    first ??= said(row);
    if (folder !== null && first !== null) return { id: basename(path, '.jsonl'), title: titleOf((await namedIn(path)) ?? first), folder };
  }
  return null;
}

export function claudeCode({ home, env }: Person): Harness {
  const moved = env['CLAUDE_CONFIG_DIR'];
  const root = moved ?? join(home, '.claude');
  const projects = join(root, 'projects');
  const files = async (): Promise<string[]> => {
    const folders = await namesIn(projects);
    return (await Promise.all(folders.map(async (folder) => (await namesIn(join(projects, folder))).filter((name) => name.endsWith('.jsonl')).map((name) => join(projects, folder, name))))).flat();
  };

  return {
    id: 'claude-code',
    name: NAME,
    program: 'claude',
    sessions: async (limit) => newestSessions(await files(), limit, summaryOf),
    async session(id) {
      const [file] = await newestFirst((await files()).filter((path) => basename(path, '.jsonl') === id));
      if (file === undefined) return null;
      const summary = await summaryOf(file.path);
      if (summary === null) return null;
      const entries: SessionEntry[] = [];
      for await (const row of jsonLines(file.path)) entries.push(...entriesOf(row));
      return { ...summary, updatedAt: file.updatedAt, source: file.path, entries };
    },
    launch: ({ sessionId, newId, folder, prompt, permission, model }) => ({
      program: 'claude',
      args: ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', MODES[permission], ...(model === undefined ? [] : ['--model', model]), ...(sessionId === null ? ['--session-id', newId] : ['--resume', sessionId])],
      input: prompt,
      folder,
      env: {},
      sessionId: sessionId ?? newId,
    }),
    openCommand: ({ id }) => ['claude', '--resume', id],
    sessionIdIn: (output) => /"session_id":"([^"]+)"/.exec(output)?.[1] ?? null,
    cannot: () => null,
    ...jsonSetup(NAME, {
      skills: join(root, 'skills'),
      agents: { folder: join(root, 'agents'), endings: ['.md'], fresh: (name) => ({ name }) },
      servers: {
        path: moved === undefined ? join(home, '.claude.json') : join(moved, '.claude.json'),
        what: `${NAME}’s settings`,
        under: 'mcpServers',
        known: ['type', 'command', 'args', 'env', 'url', 'headers'],
        fresh: {},
        from: ({ type, command, args, env: variables, url, headers }) => ({ type: type ?? 'stdio', command, args, env: variables, url, headers }),
        to: (server) => ({ ...server }),
      },
    }),
  };
}
