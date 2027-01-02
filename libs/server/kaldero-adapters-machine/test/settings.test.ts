import type { Harness, SetupEntry, SetupItem } from '@konjir/kaldero-core';
import { chmod, lstat, mkdir, readFile, rename, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { claudeCode, codex, copilot, opencode, personsEnvironment, type Person } from '../src/index.ts';
import { person, used } from './worlds.ts';

const docs: SetupItem = { kind: 'mcp-server', name: 'docs', server: { type: 'stdio', command: 'docs', args: [], env: {} } };

async function write({ home }: Person, path: string, text: string): Promise<string> {
  const whole = join(home, path);
  await mkdir(dirname(whole), { recursive: true });
  await writeFile(whole, text);
  return whole;
}
const entry = async (harness: Harness, name: string): Promise<SetupEntry | undefined> => (await harness.setup()).find((each) => each.name === name);

it('leaves the rest of a TOML file as it was, comments and order too', async () => {
  const someone = await person();
  const before = '# mine\nmodel = "gpt"   # the big one\n\n[mcp_servers.other]\ncommand = "other"\n\n# about docs\n[mcp_servers.docs]\ncommand = "old"\nstartup_timeout_sec = 20\n\n[mcp_servers.docs.env]\nA = "1"\n\n[profiles.fast]\nmodel = "small" # quick\n';
  const path = await write(someone, '.codex/config.toml', before);
  const harness = codex(someone);
  expect(await entry(harness, 'docs')).toMatchObject({ only: ['startup_timeout_sec'] });
  await harness.write(docs);
  // What only Codex knows about the server is kept.
  expect(await readFile(path, 'utf8')).toBe(before.replace('command = "old"\nstartup_timeout_sec = 20\n\n[mcp_servers.docs.env]\nA = "1"\n', 'command = "docs"\nstartup_timeout_sec = 20\n'));
  await harness.remove('mcp-server', 'docs');
  const after = await readFile(path, 'utf8');
  expect(after).not.toContain('mcp_servers.docs');
  for (const kept of ['# mine', '# the big one', '[mcp_servers.other]', 'model = "small" # quick']) expect(after).toContain(kept);
});

it('refuses to change TOML it can’t change cleanly, and leaves the file alone', async () => {
  for (const text of ['mcp_servers = { docs = { command = "old" } }\n', '[mcp_servers]\ndocs.command = "old"\n', 'note = """\n[mcp_servers.docs]\n"""\n[mcp_servers.docs]\ncommand = "old"\n', 'not toml at all']) {
    const someone = await person();
    const path = await write(someone, '.codex/config.toml', text);
    await expect(codex(someone).write(docs)).rejects.toMatchObject({ name: 'PortError', code: 'invalid' });
    expect(await readFile(path, 'utf8')).toBe(text);
  }
});

it('leaves the rest of a JSON file as it was, comments too, and refuses one it can’t read', async () => {
  const someone = await person();
  const path = await write(someone, '.config/opencode/opencode.jsonc', '{\n  // mine\n  "model": "a/b",\n  "mcp": {\n    "docs": { "type": "local", "command": ["old"], "enabled": false, "timeout": 9 }, // why\n  },\n}\n');
  const harness = opencode(someone);
  expect(await entry(harness, 'docs')).toMatchObject({ only: ['enabled', 'timeout'] });
  await harness.write(docs);
  const after = await readFile(path, 'utf8');
  for (const kept of ['// mine', '"model": "a/b"', '// why', '"enabled": false', '"timeout": 9']) expect(after).toContain(kept);

  const broken = '{ "mcpServers": { "docs": ';
  const other = await write(someone, '.claude.json', broken);
  await expect(claudeCode(someone).write(docs)).rejects.toMatchObject({ code: 'invalid' });
  await expect(claudeCode(someone).setup()).rejects.toMatchObject({ code: 'invalid' });
  expect(await readFile(other, 'utf8')).toBe(broken);
});

it('writes through a link, and keeps who may read the file', async () => {
  const someone = await person();
  const real = await write(someone, 'dotfiles/claude.json', '{"mcpServers":{}}');
  await chmod(real, 0o600);
  await symlink(real, join(someone.home, '.claude.json'));
  await claudeCode(someone).write(docs);
  expect((await lstat(join(someone.home, '.claude.json'))).isSymbolicLink()).toBe(true);
  expect(JSON.parse(await readFile(real, 'utf8'))).toEqual({ mcpServers: { docs: { type: 'stdio', command: 'docs' } } });
  expect((await stat(real)).mode & 0o777).toBe(0o600);
});

it('says why an item can’t be taken in, and never repeats a secret', async () => {
  const someone = await person();
  const secret = 'ghp_0123456789abcdefghij';
  await write(someone, '.copilot/mcp-config.json', JSON.stringify({ mcpServers: { issues: { type: 'http', url: 'https://example.com', headers: { Authorization: `Bearer ${secret}` }, tools: ['*'] }, old: { type: 'sse', url: 'https://example.com' }, few: { type: 'local', command: 'few', tools: ['one'] } } }));
  await write(someone, '.copilot/skills/picture/SKILL.md', '---\nname: picture\ndescription: Has a picture.\n---\n');
  await writeFile(join(someone.home, '.copilot/skills/picture/logo.png'), Uint8Array.of(0x89, 0x50, 0xff, 0xfe));
  await write(someone, '.copilot/skills/cloned/SKILL.md', '---\ndescription: Cloned.\n---\n');
  await mkdir(join(someone.home, '.copilot/skills/cloned/.git'));
  const harness = copilot(someone);
  const all = await harness.setup();
  expect(JSON.stringify(all)).not.toContain(secret);
  const why = Object.fromEntries(all.map((each) => [each.name, each.item === null ? each.why : each.only]));
  expect(why['issues']).toContain('Authorization looks like a secret');
  expect(why['picture']).toContain('logo.png is not text');
  expect(why['cloned']).toContain('git repository');
  expect(why['old']).toContain('not one Kaldero knows');
  expect(why['few']).toEqual(['tools']);
  await expect(harness.remove('skill', 'cloned')).rejects.toMatchObject({ code: 'invalid' });
});

it('keeps what only the harness knows about an agent', async () => {
  const someone = await person();
  const agent: SetupItem = { kind: 'agent', name: 'reviewer', description: 'New.', instructions: 'Be new.' };
  const markdown = await write(someone, '.claude/agents/reviewer.md', '---\nname: reviewer\ndescription: Old.\nmodel: opus # the best\ntools: Read, Grep\n---\n\nBe old.\n');
  expect(await entry(claudeCode(someone), 'reviewer')).toMatchObject({ item: { description: 'Old.', instructions: 'Be old.' }, only: ['model', 'tools'] });
  await claudeCode(someone).write(agent);
  expect(await readFile(markdown, 'utf8')).toBe('---\nname: reviewer\ndescription: New.\nmodel: opus # the best\ntools: Read, Grep\n---\n\nBe new.\n');
  const toml = await write(someone, '.codex/agents/some-file.toml', 'name = "reviewer"\ndescription = "Old."\nmodel = "gpt"\ndeveloper_instructions = "Be old."\n');
  await codex(someone).write(agent);
  expect(await readFile(toml, 'utf8')).toContain('model = "gpt"');
  expect(await entry(codex(someone), 'reviewer')).toMatchObject({ item: agent, only: ['model'] });
});

it('says what Codex can’t have', () => {
  const harness = codex({ home: '/nowhere', env: {} });
  const server = (fields: object): string | null => harness.cannot({ kind: 'mcp-server', name: 'x', server: { type: 'stdio', command: 'x', args: [], env: {}, ...fields } as never });
  expect(server({ args: ['--key=${KEY}'] })).toContain('not in its command or address');
  expect(server({ env: { A: '${B}' } })).toContain('under its own name');
  expect(server({ type: 'http', url: 'https://x', headers: { 'X-A': 'v ${B}' } })).toContain('X-A');
  expect(server({ env: { A: '${A}' } })).toBe(null);
});

it('calls a Claude Code session by the name it was given last, and passes over one with nothing said', async () => {
  const someone = await person();
  await used['claude-code'](someone);
  const folder = join(someone.home, '.claude/projects/-work-project');
  const [name] = (await claudeCode(someone).sessions(5)).map((each) => each.id);
  const path = join(folder, `${name}.jsonl`);
  const text = await readFile(path, 'utf8');
  await writeFile(path, `${text}${JSON.stringify({ type: 'ai-title', aiTitle: 'Made up' })}\n${JSON.stringify({ type: 'custom-title', customTitle: 'Given' })}\n{"half":`);
  await writeFile(join(folder, 'empty.jsonl'), '{"type":"mode"}\n');
  expect((await claudeCode(someone).sessions(5)).map((each) => each.title)).toEqual(['Given']);
});

it('reads a Codex session that Codex has compressed', async () => {
  const someone = await person();
  await used.codex(someone);
  const folder = join(someone.home, '.codex/sessions/2027/01/02');
  const [session] = await codex(someone).sessions(1);
  const path = join(folder, `rollout-2027-01-02T04-30-34-${session?.id}.jsonl`);
  const { zstdCompressSync } = await import('node:zlib');
  await writeFile(`${path}.zst`, zstdCompressSync(await readFile(path)));
  await rename(path, join(someone.home, 'gone'));
  expect((await codex(someone).session(session?.id ?? ''))?.entries).toHaveLength(3);
});

it('looks where the person moved a harness to', async () => {
  const someone = await person();
  await used['claude-code'](someone);
  expect(await claudeCode({ home: '/nowhere', env: { CLAUDE_CONFIG_DIR: join(someone.home, '.claude') } }).sessions(5)).toHaveLength(1);
});

it.skipIf(process.platform === 'win32')('asks the person’s shell for its variables only when it has to', async () => {
  const someone = await person();
  const shell = await write(someone, 'shell', '#!/bin/sh\necho "Welcome!"\nADDED=yes PATH="$PATH:/theirs" exec /bin/sh -c "$2"\n');
  await chmod(shell, 0o755);
  const env = { PATH: process.env['PATH'], SHELL: shell, CLAUDECODE: '1' };
  const found = await personsEnvironment(env);
  expect([found['ADDED'], found['PATH']?.endsWith(':/theirs'), found['CLAUDECODE']]).toEqual(['yes', true, undefined]);
  expect((await personsEnvironment({ ...env, SHLVL: '1' }))['ADDED']).toBe(undefined);
  expect((await personsEnvironment({ ...env, SHELL: '/no/such/shell' }))['PATH']).toBe(env.PATH);
});
