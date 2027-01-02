import type { Harness, SessionEntry } from '@konjir/kaldero-core';
import { basename, dirname, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { asList, asObject, asText, jsonLines, namesIn, newestFirst, readText } from './files.ts';
import { jsonSetup, type Person } from './json-harness.ts';
import { newestSessions, SUMMARY_BYTES, timeOf, titleOf, toolEntry, words } from './transcripts.ts';

const NAME = 'GitHub Copilot';
const ALLOWED = { read: [], edit: ['--allow-tool=write'], full: ['--allow-all'] } as const;

function entriesOf(event: Record<string, unknown>): SessionEntry[] {
  const data = asObject(event['data']) ?? {};
  // What an agent's own agents said is theirs, and not this conversation's.
  if (typeof data['parentToolCallId'] === 'string') return [];
  const at = timeOf(event['timestamp']);
  const text = asText(data['content']) ?? '';
  const said = text.trim() === '' ? [] : [text];
  if (event['type'] === 'user.message') return said.map((each) => words('person', each, at));
  if (event['type'] !== 'assistant.message') return [];
  const tools = asList(data['toolRequests']).map((each) => toolEntry(asText(asObject(each)?.['name']) ?? 'tool', asObject(each)?.['arguments'], at));
  return [...said.map((each) => words('agent', each, at)), ...tools];
}

async function summaryOf(path: string) {
  const about = asObject(parseYaml((await readText(join(dirname(path), 'workspace.yaml'))) ?? '')) ?? {};
  let folder = asText(about['cwd']);
  let title = asText(about['name']);
  for await (const event of jsonLines(path, { most: SUMMARY_BYTES })) {
    if (folder !== null && title !== null) break;
    folder ??= asText(asObject(asObject(event['data'])?.['context'])?.['cwd']);
    title ??= entriesOf(event).find((entry) => entry.from === 'person')?.text ?? null;
  }
  return folder === null || title === null ? null : { id: basename(dirname(path)), title: titleOf(title), folder };
}

export function copilot({ home, env }: Person): Harness {
  const root = env['COPILOT_HOME'] ?? join(home, '.copilot');
  const states = join(root, 'session-state');
  const fileOf = (id: string): string => join(states, id, 'events.jsonl');

  return {
    id: 'copilot',
    name: NAME,
    program: 'copilot',
    sessions: async (limit) => newestSessions((await namesIn(states)).map(fileOf), limit, summaryOf),
    async session(id) {
      // Only a name that is there is made into a path.
      const [file] = await newestFirst((await namesIn(states)).filter((name) => name === id).map(fileOf));
      const summary = file === undefined ? null : await summaryOf(file.path);
      if (file === undefined || summary === null) return null;
      const entries: SessionEntry[] = [];
      for await (const event of jsonLines(file.path)) entries.push(...entriesOf(event));
      return { ...summary, updatedAt: file.updatedAt, source: file.path, entries };
    },
    launch: ({ sessionId, newId, folder, prompt, permission, model }) => ({
      program: 'copilot',
      args: ['--output-format', 'json', '--no-auto-update', ...ALLOWED[permission], ...(model === undefined ? [] : [`--model=${model}`]), sessionId === null ? `--session-id=${newId}` : `--resume=${sessionId}`],
      input: prompt,
      folder,
      env: {},
      sessionId: sessionId ?? newId,
    }),
    openCommand: ({ id }) => ['copilot', `--resume=${id}`],
    sessionIdIn: (output) => /"sessionId":"([^"]+)"/.exec(output)?.[1] ?? null,
    cannot: () => null,
    ...jsonSetup(NAME, {
      skills: join(root, 'skills'),
      agents: { folder: join(root, 'agents'), endings: ['.agent.md', '.md'], fresh: (name) => ({ name }) },
      servers: {
        path: join(root, 'mcp-config.json'),
        what: `${NAME}’s settings`,
        under: 'mcpServers',
        known: ['type', 'command', 'args', 'env', 'url', 'headers'],
        // Without a list of its tools, a server here offers none.
        fresh: { tools: ['*'] },
        from: ({ type, command, args, env: variables, url, headers }) => ({ type: type === 'local' || type === undefined ? 'stdio' : type, command, args, env: variables, url, headers }),
        to: (server) => ({ ...server, type: server.type === 'stdio' ? 'local' : 'http' }),
      },
    }),
  };
}
