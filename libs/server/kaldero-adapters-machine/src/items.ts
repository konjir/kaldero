import { setupItem, type McpServer, type SetupEntry, type SetupItem, type SetupKind } from '@konjir/kaldero-core';
import { applyEdits, modify, parse as parseJsonc, type ParseError } from 'jsonc-parser';
import { PortError } from '@konjir/core';
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseDocument, YAMLMap } from 'yaml';
import { asObject, asText, filesUnder, namesIn, readText, replaceText } from './files.ts';

export type ItemOf<Kind extends SetupKind> = Extract<SetupItem, { kind: Kind }>;

/** What was found in a harness, held to the same rules as what a person writes. */
export function toEntry(kind: SetupKind, name: string, found: Record<string, unknown>, only: readonly string[] = []): SetupEntry {
  const checked = setupItem.safeParse({ kind, name, ...found });
  if (checked.success) return { kind, name, item: checked.data, only };
  return { kind, name, item: null, why: [...new Set(checked.error.issues.map((issue) => (issue.code === 'custom' || issue.code === 'invalid_format' ? issue.message : `Its ${issue.path.join(' ') || 'form'} is not one Kaldero knows.`)))].join(' ') };
}

const unreadable = (kind: SetupKind, name: string, why: string): SetupEntry => ({ kind, name, item: null, why });
export const withoutEmpty = (fields: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && !(Array.isArray(value) && value.length === 0) && !(asObject(value) !== null && Object.keys(value as object).length === 0)));
export const others = (fields: Record<string, unknown>, known: readonly string[]): Record<string, unknown> => Object.fromEntries(Object.entries(fields).filter(([key]) => !known.includes(key)));

// Settings in JSON, with comments or without.

const FORMAT = { formattingOptions: { insertSpaces: true, tabSize: 2 } };

export function parseSettings(text: string | null, what: string): Record<string, unknown> {
  if (text === null || text.trim() === '') return {};
  const errors: ParseError[] = [];
  const value = asObject(parseJsonc(text, errors, { allowTrailingComma: true }));
  if (value === null || errors.length > 0) throw new PortError('invalid', `${what} can’t be read: the file is not valid JSON. Kaldero leaves it alone until it is.`);
  return value;
}

/** Sets one value in a settings file, or removes it when `value` is undefined. Everything else keeps its text, comments too. */
export async function editSettings(path: string, what: string, at: readonly string[], value: unknown): Promise<void> {
  const before = await readText(path);
  // Read first, so that a file nobody can read is never written to.
  parseSettings(before, what);
  const text = before === null || before.trim() === '' ? '{}\n' : before;
  await replaceText(path, before, applyEdits(text, modify(text, [...at], value, FORMAT)));
}

// Skills: a folder each.

const MOST_FILES = 200;
const MOST_BYTES = 1_000_000;

/** What systems and languages leave in a folder, which is no part of a skill. */
const LITTER = /(^|\/)(\.DS_Store|Thumbs\.db|__pycache__\/.*)$/;
const isCheckout = (folder: string): Promise<boolean> => stat(join(folder, '.git')).then(() => true, () => false);

async function readSkill(folder: string, name: string): Promise<SetupEntry | null> {
  const path = join(folder, name);
  if (!(await stat(path).then((info) => info.isDirectory(), () => false))) return null;
  const text = await readText(join(path, 'SKILL.md'));
  if (text === null) return null;
  const files: Record<string, { text: string; executable: boolean }> = {};
  if (await isCheckout(path)) return unreadable('skill', name, 'It is a git repository of its own, so Kaldero leaves it to git.');
  const paths = (await filesUnder(path, MOST_FILES)).filter((each) => !LITTER.test(each));
  if (paths.length > MOST_FILES) return unreadable('skill', name, `It has more than ${MOST_FILES} files.`);
  let size = 0;
  for (const file of paths.filter((each) => each !== 'SKILL.md')) {
    const info = await stat(join(path, file));
    size += info.size;
    if (size > MOST_BYTES) return unreadable('skill', name, 'It is larger than 1 MB.');
    const bytes = await readFile(join(path, file));
    const decoded = bytes.toString('utf8');
    if (!Buffer.from(decoded, 'utf8').equals(bytes)) return unreadable('skill', name, `${file} is not text, and Kaldero carries only text.`);
    files[file] = { text: decoded, executable: (info.mode & 0o100) !== 0 };
  }
  return toEntry('skill', name, { text, files });
}

export async function readSkills(folder: string): Promise<SetupEntry[]> {
  const found = await Promise.all((await namesIn(folder)).filter((name) => !name.startsWith('.')).map((name) => readSkill(folder, name)));
  return found.filter((entry) => entry !== null);
}

let counter = 0;

/** Writes the whole folder beside the old one and then puts it in its place, so that no file of an older version stays. */
export async function writeSkill(folder: string, { name, text, files }: ItemOf<'skill'>): Promise<void> {
  if (await isCheckout(join(folder, name))) throw new PortError('invalid', `The skill ${name} is a git repository of its own, so Kaldero leaves it to git.`);
  counter += 1;
  // A harness passes over a name that begins with a dot.
  const temporary = join(folder, `.kaldero-${process.pid}-${counter}`);
  const old = `${temporary}-old`;
  try {
    for (const [path, file] of Object.entries({ ...files, 'SKILL.md': { text, executable: false } })) {
      const target = join(temporary, ...path.split('/'));
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, file.text);
      if (file.executable) await chmod(target, 0o755);
    }
    const place = join(folder, name);
    const moved = await rename(place, old).then(() => true, () => false);
    try {
      await rename(temporary, place);
    } catch (error) {
      if (moved) await rename(old, place);
      throw error;
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
    await rm(old, { recursive: true, force: true });
  }
}

export async function removeSkill(folder: string, name: string): Promise<void> {
  if (await isCheckout(join(folder, name))) throw new PortError('invalid', `The skill ${name} is a git repository of its own, so Kaldero leaves it to git.`);
  await rm(join(folder, name), { recursive: true, force: true });
}

// Agents, in the form three harnesses share: Markdown with a header.

const HEADER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

function splitAgent(text: string): { header: YAMLMap | null; fields: Record<string, unknown>; body: string } {
  const match = HEADER.exec(text);
  if (match === null) return { header: null, fields: {}, body: text };
  const document = parseDocument(match[1] ?? '');
  const broken = document.errors.length > 0 || !(document.contents instanceof YAMLMap);
  return { header: broken ? null : (document.contents as YAMLMap), fields: broken ? {} : (asObject(document.toJS()) ?? {}), body: text.slice(match[0].length) };
}

/** A folder of agents, one Markdown file each. */
export interface AgentFolder {
  readonly folder: string;
  /** What its files' names end in: the one to write first, then others that are read. */
  readonly endings: readonly [string, ...string[]];
  /** The header's fields for an agent that is new, besides its description. */
  readonly fresh: (name: string) => Record<string, string>;
}

async function agentFiles({ folder, endings }: AgentFolder): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const file of await namesIn(folder)) {
    const ending = endings.find((each) => file.endsWith(each));
    if (ending !== undefined) files.set(file.slice(0, -ending.length), join(folder, file));
  }
  return files;
}

export async function readAgents(where: AgentFolder): Promise<SetupEntry[]> {
  return Promise.all(
    [...(await agentFiles(where))].map(async ([name, path]) => {
      const { fields, body } = splitAgent((await readText(path)) ?? '');
      const own = where.fresh(name);
      const only = Object.entries(fields).filter(([key, value]) => key !== 'description' && own[key] !== value).map(([key]) => key);
      return toEntry('agent', name, { description: asText(fields['description']) ?? '', instructions: body }, only);
    }),
  );
}

export async function writeAgent(where: AgentFolder, { name, description, instructions }: ItemOf<'agent'>): Promise<void> {
  const path = (await agentFiles(where)).get(name) ?? join(where.folder, `${name}${where.endings[0]}`);
  const before = await readText(path);
  const header = before === null ? null : splitAgent(before).header;
  const document = parseDocument('{}');
  const fields = header ?? new YAMLMap();
  if (header === null) for (const [key, value] of Object.entries(where.fresh(name))) fields.set(key, value);
  fields.set('description', description);
  fields.flow = false;
  document.contents = fields as typeof document.contents;
  await replaceText(path, before, `---\n${document.toString({ lineWidth: 0 })}---\n\n${instructions}\n`);
}

export async function removeAgent(where: AgentFolder, name: string): Promise<void> {
  const path = (await agentFiles(where)).get(name);
  if (path !== undefined) await rm(path, { force: true });
}

// MCP servers, where they are kept in JSON.

export type Fields = Record<string, unknown>;

/** How one harness writes an MCP server in its JSON settings. */
export interface ServerForm {
  readonly path: string;
  /** For a person: "Claude Code’s settings". */
  readonly what: string;
  /** The field the servers are under. */
  readonly under: string;
  /** The fields that `to` writes and `from` reads. Any other is the harness's own, and is kept. */
  readonly known: readonly string[];
  from(fields: Fields): Record<string, unknown>;
  to(server: McpServer): Fields;
  /** Which of the harness's own fields stand as they would on a server just added, and so say nothing. */
  readonly fresh: Fields;
}

export async function readServers(form: ServerForm): Promise<SetupEntry[]> {
  const servers = asObject(parseSettings(await readText(form.path), form.what)[form.under]) ?? {};
  return Object.entries(servers).map(([name, value]) => {
    const fields = asObject(value);
    if (fields === null) return unreadable('mcp-server', name, 'It is not one Kaldero knows how to read.');
    const only = Object.entries(others(fields, form.known)).filter(([key, each]) => JSON.stringify(each) !== JSON.stringify(form.fresh[key])).map(([key]) => key);
    return toEntry('mcp-server', name, { server: withoutEmpty(form.from(fields)) }, only);
  });
}

export async function writeServer(form: ServerForm, { name, server }: ItemOf<'mcp-server'>): Promise<void> {
  const before = asObject(asObject(parseSettings(await readText(form.path), form.what)[form.under])?.[name]) ?? form.fresh;
  await editSettings(form.path, form.what, [form.under, name], { ...withoutEmpty(form.to(server)), ...others(before, form.known) });
}

export async function removeServer(form: ServerForm, name: string): Promise<void> {
  const servers = asObject(parseSettings(await readText(form.path), form.what)[form.under]);
  if (servers !== null && name in servers) await editSettings(form.path, form.what, [form.under, name], undefined);
}
