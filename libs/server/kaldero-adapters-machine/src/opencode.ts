import { PortError } from '@konjir/core';
import type { Harness, SessionEntry } from '@konjir/kaldero-core';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { asList, asObject, asText, fileError, parseObject } from './files.ts';
import { jsonSetup, type Person } from './json-harness.ts';
import { titleOf, toolEntry, words } from './transcripts.ts';

const NAME = 'OpenCode';
const LOOKING = { '*': 'deny', read: 'allow', glob: 'allow', grep: 'allow', list: 'allow', skill: 'allow', todowrite: 'allow' } as const;
/** It has no sandbox, so an agent that may only edit gets no command line. */
const RULES = { read: LOOKING, edit: { ...LOOKING, edit: 'allow' }, full: null } as const;

/** `${NAME}` is `{env:NAME}` here, in any text. */
const toOwn = (value: unknown): unknown => mapText(value, (text) => text.replaceAll(/\$\{([A-Za-z_]\w*)\}/g, '{env:$1}'));
const fromOwn = (value: unknown): unknown => mapText(value, (text) => text.replaceAll(/\{env:([A-Za-z_]\w*)\}/g, '${$1}'));
function mapText(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value);
  if (Array.isArray(value)) return value.map((each) => mapText(each, change));
  const fields = asObject(value);
  return fields === null ? value : Object.fromEntries(Object.entries(fields).map(([key, each]) => [key, mapText(each, change)]));
}

function entriesOf(role: unknown, part: Record<string, unknown>, at: number): SessionEntry[] {
  const text = asText(part['text']);
  if (part['type'] === 'text' && part['synthetic'] !== true && part['ignored'] !== true && text !== null && text.trim() !== '') return [words(role === 'user' ? 'person' : 'agent', text, at)];
  return part['type'] === 'tool' ? [toolEntry(asText(part['tool']) ?? 'tool', asObject(part['state'])?.['input'], at)] : [];
}

interface SessionRow {
  readonly id: string;
  readonly title: string;
  readonly folder: string;
  readonly updatedAt: number;
}
const COLUMNS = 'id, title, directory as folder, time_updated as updatedAt';

const toSummary = (row: unknown) => {
  const { id, title, folder, updatedAt } = row as SessionRow;
  return { id, title: titleOf(title), folder, updatedAt };
};

export function opencode({ home, env }: Person): Harness {
  const database = join(env['XDG_DATA_HOME'] ?? join(home, '.local', 'share'), 'opencode', 'opencode.db');
  const config = join(env['XDG_CONFIG_HOME'] ?? join(home, '.config'), 'opencode');
  const settings = [join(config, 'opencode.jsonc'), join(config, 'opencode.json')].find((path) => existsSync(path)) ?? join(config, 'opencode.json');

  /** Reads OpenCode's database, which OpenCode may be writing to. Nothing is there when it was never used. */
  function read<T>(query: (db: DatabaseSync) => T, none: T): T {
    if (!existsSync(database)) return none;
    try {
      const db = new DatabaseSync(database, { readOnly: true, timeout: 2_000 });
      try {
        return query(db);
      } finally {
        db.close();
      }
    } catch (error) {
      if (error instanceof Error && /no such (table|column)/.test(error.message)) throw new PortError('unknown', 'This version of OpenCode keeps its sessions in a way Kaldero doesn’t know.', { cause: error });
      throw fileError(error, `${NAME}’s sessions`);
    }
  }

  return {
    id: 'opencode',
    name: NAME,
    program: 'opencode',
    // A session with a parent is an agent's own agent, and belongs to that one.
    sessions: async (limit) => read((db) => db.prepare(`select ${COLUMNS} from session where parent_id is null and time_archived is null order by time_updated desc, id limit ?`).all(limit).map(toSummary), []),
    session: async (id) =>
      read((db) => {
        const row = db.prepare(`select ${COLUMNS} from session where id = ?`).get(id);
        if (row === undefined) return null;
        const parts = db.prepare('select m.data as message, p.data as part, p.time_created as at from part p join message m on m.id = p.message_id where p.session_id = ? order by m.time_created, m.id, p.id').all(id);
        const entries = parts.flatMap((each) => entriesOf(parseObject(String(each['message']))?.['role'], parseObject(String(each['part'])) ?? {}, Number(each['at'])));
        return { ...toSummary(row), source: database, entries };
      }, null),
    launch: ({ sessionId, folder, prompt, permission, model }) => ({
      program: 'opencode',
      args: ['run', '--format', 'json', ...(permission === 'full' ? ['--auto'] : []), ...(model === undefined ? [] : ['--model', model]), ...(sessionId === null ? [] : ['--session', sessionId])],
      input: prompt,
      folder,
      env: RULES[permission] === null ? {} : { OPENCODE_PERMISSION: JSON.stringify(RULES[permission]) },
      sessionId,
    }),
    openCommand: ({ id }) => ['opencode', '--session', id],
    sessionIdIn: (output) => /"sessionID":"([^"]+)"/.exec(output)?.[1] ?? null,
    cannot: () => null,
    ...jsonSetup(NAME, {
      skills: join(config, 'skills'),
      agents: { folder: join(config, 'agents'), endings: ['.md'], fresh: () => ({ mode: 'subagent' }) },
      servers: {
        path: settings,
        what: `${NAME}’s settings`,
        under: 'mcp',
        known: ['type', 'command', 'environment', 'url', 'headers'],
        fresh: { enabled: true },
        from({ type, command, environment, url, headers }) {
          const [program, ...args] = asList(command);
          return fromOwn(type === 'remote' ? { type: 'http', url, headers } : { type: type === 'local' ? 'stdio' : type, command: program, args, env: environment }) as Record<string, unknown>;
        },
        to: (server) => toOwn(server.type === 'stdio' ? { type: 'local', command: [server.command, ...server.args], environment: server.env } : { type: 'remote', url: server.url, headers: server.headers }) as Record<string, unknown>,
      },
    }),
  };
}
