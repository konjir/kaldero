import { PortError } from '@konjir/core';
import type { Harness, McpServer, SessionEntry, SetupEntry } from '@konjir/kaldero-core';
import { rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parse, stringify, type TomlTable } from 'smol-toml';
import { asList, asObject, asText, filesUnder, jsonLines, namesIn, newestFirst, parseObject, readText, replaceText } from './files.ts';
import { others, readSkills, removeSkill, toEntry, withoutEmpty, writeSkill, type Fields, type ItemOf } from './items.ts';
import { guarded, type Person } from './json-harness.ts';
import { isAdded, newestSessions, SUMMARY_BYTES, timeOf, titleOf, toolEntry, words } from './transcripts.ts';

const NAME = 'Codex';
const SETTINGS = `${NAME}’s settings`;
const SANDBOXES = { read: 'read-only', edit: 'workspace-write', full: 'danger-full-access' } as const;
const MOST_SESSIONS = 100_000;
/** A rollout's file is named by when it began and the session's ID. */
const ID_IN_NAME = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl(\.zst)?$/;

const payloadOf = (row: Fields): Fields => asObject(row['payload']) ?? {};

function entriesOf(row: Fields): SessionEntry[] {
  // The same things are told again as events. What the model was given is the one record every version has.
  if (row['type'] !== 'response_item') return [];
  const item = payloadOf(row);
  const at = timeOf(row['timestamp']);
  switch (item['type']) {
    case 'message': {
      if (item['role'] !== 'user' && item['role'] !== 'assistant') return [];
      // Newer versions say which parts the person wrote. Older ones leave it to be seen from the text.
      const kinds = asList(asObject(item['internal_chat_message_metadata_passthrough'])?.['content_item_kinds']);
      const parts = asList(item['content']).map((part, index) => ({ text: asText(asObject(part)?.['text']) ?? '', kind: asText(kinds[index]) }));
      const person = item['role'] === 'user';
      const text = parts.filter((part) => part.text.trim() !== '' && (!person || (part.kind === null || part.kind === 'unknown' ? !isAdded(part.text) : part.kind.startsWith('user.')))).map((part) => part.text).join('\n\n');
      return text === '' ? [] : [words(person ? 'person' : 'agent', text, at)];
    }
    case 'function_call':
      return [toolEntry(asText(item['name']) ?? 'tool', parseObject(asText(item['arguments']) ?? '') ?? item['arguments'], at)];
    case 'custom_tool_call':
      return [toolEntry(asText(item['name']) ?? 'tool', item['input'], at)];
    case 'local_shell_call':
      return [toolEntry('shell', item['action'], at)];
    default:
      return [];
  }
}

async function summaryOf(path: string) {
  let about: { id: string; folder: string } | null = null;
  for await (const row of jsonLines(path, { most: SUMMARY_BYTES })) {
    if (about === null && row['type'] === 'session_meta') {
      const meta = payloadOf(row);
      const [id, folder] = [asText(meta['id']), asText(meta['cwd'])];
      // A session whose source is another session is an agent's own agent, and belongs to that one.
      if (id === null || folder === null || asObject(meta['source']) !== null || meta['thread_source'] === 'subagent') return null;
      about = { id, folder };
    }
    const first = entriesOf(row).find((entry) => entry.from === 'person');
    if (about !== null && first !== undefined) return { ...about, title: titleOf(first.text) };
  }
  return null;
}

// MCP servers. Codex never fills in `${NAME}`: it names variables in fields of their own.

const KNOWN = ['command', 'args', 'env', 'env_vars', 'url', 'http_headers', 'env_http_headers', 'bearer_token_env_var'];
const REFERENCE = /\$\{[A-Za-z_]\w*\}/;
const whole = (value: string): string | undefined => /^\$\{([A-Za-z_]\w*)\}$/.exec(value)?.[1];
const bearer = (name: string, value: string): string | undefined => (name === 'Authorization' ? /^Bearer \$\{([A-Za-z_]\w*)\}$/.exec(value)?.[1] : undefined);

function whyNot(server: McpServer): string | null {
  const plain = server.type === 'stdio' ? [server.command, ...server.args] : [server.url];
  if (plain.some((value) => REFERENCE.test(value))) return 'Codex fills in variables only for a server’s environment and headers, not in its command or address.';
  if (server.type === 'stdio') {
    const renamed = Object.entries(server.env).find(([name, value]) => REFERENCE.test(value) && whole(value) !== name);
    return renamed === undefined ? null : `Codex can only pass a variable on under its own name, and ${renamed[0]} is made from another.`;
  }
  const mixed = Object.entries(server.headers).find(([name, value]) => REFERENCE.test(value) && whole(value) === undefined && bearer(name, value) === undefined);
  return mixed === undefined ? null : `Codex can’t put a variable inside other text, as the header ${mixed[0]} does.`;
}

function toOwn(server: McpServer): Fields {
  if (server.type === 'stdio') {
    const all = Object.entries(server.env);
    return withoutEmpty({ command: server.command, args: server.args, env: Object.fromEntries(all.filter(([, value]) => whole(value) === undefined)), env_vars: all.filter(([, value]) => whole(value) !== undefined).map(([name]) => name) });
  }
  const all = Object.entries(server.headers);
  return withoutEmpty({
    url: server.url,
    bearer_token_env_var: all.map(([name, value]) => bearer(name, value)).find((name) => name !== undefined),
    http_headers: Object.fromEntries(all.filter(([, value]) => !REFERENCE.test(value))),
    env_http_headers: Object.fromEntries(all.flatMap(([name, value]) => (whole(value) === undefined ? [] : [[name, whole(value)]]))),
  });
}

const reference = (name: unknown): string => `\${${String(name)}}`;

function fromOwn(fields: Fields): Record<string, unknown> {
  if (fields['url'] === undefined) return { type: 'stdio', command: fields['command'], args: fields['args'], env: { ...asObject(fields['env']), ...Object.fromEntries(asList(fields['env_vars']).map((name) => [typeof name === 'string' ? name : asObject(name)?.['name'], reference(typeof name === 'string' ? name : asObject(name)?.['name'])])) } };
  const token = fields['bearer_token_env_var'];
  return { type: 'http', url: fields['url'], headers: { ...asObject(fields['http_headers']), ...Object.fromEntries(Object.entries(asObject(fields['env_http_headers']) ?? {}).map(([name, value]) => [name, reference(value)])), ...(token === undefined ? {} : { Authorization: `Bearer ${reference(token)}` }) } };
}

// Settings in TOML. The part that is a server's own is replaced as text, so that the rest keeps its comments and its order.

function parseToml(text: string, what: string): TomlTable {
  try {
    return parse(text);
  } catch (error) {
    throw new PortError('invalid', `${what} can’t be read: the file is not valid TOML. Kaldero leaves it alone until it is.`, { cause: error });
  }
}

/** The names in a table's header, such as `[mcp_servers."my server".env]`, or null for any other line. */
function headerOf(line: string): string[] | null {
  if (!/^\s*\[/.test(line)) return null;
  try {
    const names: string[] = [];
    let table: unknown = parse(line);
    for (let fields = asObject(Array.isArray(table) ? table[0] : table); fields !== null; fields = asObject(Array.isArray(table) ? table[0] : table)) {
      const [name] = Object.keys(fields);
      if (name === undefined) break;
      names.push(name);
      table = fields[name];
    }
    return names;
  } catch {
    return null;
  }
}

const serversIn = (settings: TomlTable): Fields => asObject(settings['mcp_servers']) ?? {};

/** Without what TOML's reader adds to its tables, so that two can be compared. */
const bare = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/** The settings with one server replaced, or taken out when `fields` is null. */
export function withServer(text: string, name: string, fields: Fields | null): string {
  const before = parseToml(text, SETTINGS);
  const kept: string[] = [];
  let at: number | null = null;
  let inside = false;
  for (const line of text.split('\n')) {
    const header = headerOf(line);
    if (header !== null) inside = header[0] === 'mcp_servers' && header[1] === name;
    if (!inside) kept.push(line);
    else at ??= kept.length;
  }
  const block = fields === null ? [] : stringify({ mcp_servers: { [name]: fields } }).trimEnd().split('\n').filter((line) => line.trim() !== '[mcp_servers]');
  if (at === null) {
    while (kept.length > 0 && kept.at(-1)?.trim() === '') kept.pop();
    at = kept.length;
    if (kept.length > 0 && block.length > 0) block.unshift('');
    block.push('');
  } else if (block.length > 0) block.push('');
  const after = kept.toSpliced(at, 0, ...block).join('\n');

  // What was meant is checked against what was made: a server can be written in ways that this doesn't know.
  const { [name]: _replaced, ...rest } = serversIn(before);
  const meant = fields === null ? rest : { ...rest, [name]: fields };
  const made = parseToml(after, SETTINGS);
  if (!isDeepStrictEqual(bare({ ...before, mcp_servers: undefined }), bare({ ...made, mcp_servers: undefined })) || !isDeepStrictEqual(bare(serversIn(made)), bare(meant))) {
    throw new PortError('invalid', `Kaldero can’t change the server ${name} in ${SETTINGS} without touching something else there. Change it by hand in config.toml.`);
  }
  return after;
}

export function codex({ home, env }: Person): Harness {
  const root = env['CODEX_HOME'] ?? join(home, '.codex');
  const settings = join(root, 'config.toml');
  const skills = join(root, 'skills');
  const agents = join(root, 'agents');
  const files = async (): Promise<string[]> => (await filesUnder(join(root, 'sessions'), MOST_SESSIONS)).filter((path) => ID_IN_NAME.test(path)).map((path) => join(root, 'sessions', path));

  async function readServers(): Promise<SetupEntry[]> {
    return Object.entries(serversIn(parseToml((await readText(settings)) ?? '', SETTINGS))).map(([name, value]) => {
      const fields = asObject(value) ?? {};
      return toEntry('mcp-server', name, { server: withoutEmpty(fromOwn(fields)) }, Object.keys(others(fields, KNOWN)));
    });
  }
  async function editServer(name: string, change: (before: Fields) => Fields | null): Promise<void> {
    const text = await readText(settings);
    const before = asObject(serversIn(parseToml(text ?? '', SETTINGS))[name]);
    const fields = change(before ?? {});
    if (fields !== null || before !== null) await replaceText(settings, text, withServer(text ?? '', name, fields));
  }

  /** Each agent is a TOML file, and is called what the file says it is. */
  async function agentFiles(): Promise<{ path: string; text: string; fields: Fields; name: string }[]> {
    const names = (await namesIn(agents)).filter((name) => name.endsWith('.toml'));
    return Promise.all(
      names.map(async (file) => {
        const path = join(agents, file);
        const text = (await readText(path)) ?? '';
        const fields: Fields = parseToml(text, `${NAME}’s agent ${file}`);
        return { path, text, fields, name: asText(fields['name']) ?? basename(file, '.toml') };
      }),
    );
  }
  const AGENT = ['name', 'description', 'developer_instructions'];
  async function writeAgent({ name, description, instructions }: ItemOf<'agent'>): Promise<void> {
    const before = (await agentFiles()).find((each) => each.name === name);
    await replaceText(before?.path ?? join(agents, `${name}.toml`), before?.text ?? null, `${stringify({ name, description, developer_instructions: instructions, ...others(before?.fields ?? {}, AGENT) }).trimEnd()}\n`);
  }

  return {
    id: 'codex',
    name: NAME,
    program: 'codex',
    sessions: async (limit) => newestSessions(await files(), limit, summaryOf),
    async session(id) {
      const [file] = await newestFirst((await files()).filter((path) => ID_IN_NAME.exec(path)?.[1] === id));
      const summary = file === undefined ? null : await summaryOf(file.path);
      if (file === undefined || summary === null) return null;
      const entries: SessionEntry[] = [];
      for await (const row of jsonLines(file.path)) entries.push(...entriesOf(row));
      return { ...summary, updatedAt: file.updatedAt, source: file.path, entries };
    },
    launch: ({ sessionId, folder, prompt, permission, model }) => ({
      program: 'codex',
      // Nobody is there to approve anything, so what the sandbox refuses stays refused.
      args: ['exec', '--json', '--sandbox', SANDBOXES[permission], '--skip-git-repo-check', '-c', 'approval_policy="never"', ...(model === undefined ? [] : ['--model', model]), ...(sessionId === null ? [] : ['resume', sessionId]), '-'],
      input: prompt,
      folder,
      env: {},
      sessionId,
    }),
    openCommand: ({ id }) => ['codex', 'resume', id],
    sessionIdIn: (output) => /"thread_id":"([^"]+)"/.exec(output)?.[1] ?? null,
    cannot: (item) => (item.kind === 'mcp-server' ? whyNot(item.server) : null),
    ...guarded(NAME, {
      async setup() {
        const own = (await agentFiles()).map(({ name, fields }) => toEntry('agent', name, { description: fields['description'], instructions: fields['developer_instructions'] }, Object.keys(others(fields, AGENT))));
        return [...(await readSkills(skills)), ...(await readServers()), ...own];
      },
      async write(item) {
        if (item.kind === 'skill') await writeSkill(skills, item);
        else if (item.kind === 'agent') await writeAgent(item);
        else await editServer(item.name, (before) => ({ ...toOwn(item.server), ...others(before, KNOWN) }));
      },
      async remove(kind, name) {
        if (kind === 'skill') await removeSkill(skills, name);
        else if (kind === 'mcp-server') await editServer(name, () => null);
        else for (const { path } of (await agentFiles()).filter((each) => each.name === name)) await rm(path, { force: true });
      },
    }),
  };
}
