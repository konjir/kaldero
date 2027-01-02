import { socketSharing } from '@konjir/adapters-node';
import { share } from '@konjir/client-api';
import { deviceOwner } from '@konjir/core';
import { execFile } from 'node:child_process';
import { access, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, expect, it } from 'vitest';
import { command, DATA_VARIABLE } from '../src/command.ts';
import { startApp } from '../src/compose.ts';

const built = fileURLToPath(new URL('../dist/cli.mjs', import.meta.url));
const folders: string[] = [];
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));

/** A data folder and a home that belong to one test, and the built command run on them as a person would. */
async function device() {
  const root = await mkdtemp(join(tmpdir(), 'cli-'));
  folders.push(root);
  const folder = join(root, 'data');
  const run = async (...argv: string[]): Promise<string> => (await promisify(execFile)(process.execPath, [built, ...argv], { env: { PATH: `${join(root, 'bin')}:${process.env['PATH'] ?? ''}`, SHLVL: '1', HOME: join(root, 'home'), [DATA_VARIABLE]: folder } })).stdout;
  const json = async <T>(...argv: string[]): Promise<T> => JSON.parse(await run(...argv)) as T;
  return { root, folder, run, json };
}

it('lists a command for every method of the API, and opens nothing to do so', async () => {
  const { folder, run } = await device();
  const help = await run('help');
  for (const each of ['storage status', 'storage persist', 'storage export-data', 'storage import-data']) expect(help).toContain(`${command} ${each}`);
  await expect(access(folder)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('creates a space on first use and finds it again on the next run', async () => {
  const { run } = await device();
  const first = JSON.parse(await run('storage', 'status')) as { spaceId: string; deviceId: string; persistent: boolean; writable: boolean };
  expect(first.spaceId.length > 0 && first.spaceId !== first.deviceId).toBe(true);
  expect([first.persistent, first.writable]).toEqual([true, true]);
  const second = JSON.parse(await run('storage', 'status')) as typeof first;
  expect([second.spaceId, second.deviceId]).toEqual([first.spaceId, first.deviceId]);
});

it('exports everything to a file, and imports it again', async () => {
  const { root, run } = await device();
  const { spaceId } = JSON.parse(await run('storage', 'status')) as { spaceId: string };
  const file = join(root, 'backup.export');
  expect(await run('storage', 'export-data', '--out', file)).toBe('');
  const bytes = await readFile(file);
  expect(bytes.subarray(0, 20).toString()).toBe('local-first-export 1');
  expect(bytes.includes(`${spaceId}/space.json`)).toBe(true);
  expect(JSON.parse(await run('storage', 'import-data', '--file', `@${file}`))).toEqual({ changes: 0, blobs: 0, held: 0, switchedSpace: false });
});

it('says so and fails when a file is not an export', async () => {
  const { folder, run } = await device();
  await run('storage', 'status');
  // The first run made the lock file, which is no export.
  const failed = await run('storage', 'import-data', '--file', `@${join(folder, 'holder.lock')}`).catch((error: { code: number; stderr: string; stdout: string }) => error);
  expect(failed).toMatchObject({ code: 1, stdout: '', stderr: 'This is not an export file, or it is damaged.\n' });
});

it('uses the data through another shell of the app that is running, and opens nothing itself', async () => {
  const { folder, run } = await device();
  // This test's own process stands in for the desktop app, holding the data.
  let served = 0;
  const desktop = share(async () => {
    const { handle, close } = await startApp(folder);
    return {
      handle(method, input, caller) {
        served += 1;
        return handle(method, input, caller);
      },
      close,
    };
  }, socketSharing(folder));
  try {
    const mine = await desktop.handle('storage.status', {}, deviceOwner);
    served = 0;
    const theirs = JSON.parse(await run('storage', 'status')) as { spaceId: string; deviceId: string };
    expect(mine).toMatchObject({ ok: true, value: { spaceId: theirs.spaceId, deviceId: theirs.deviceId } });
    expect(served).toBe(1);
  } finally {
    await desktop.close();
  }
});

/** Stands in for Claude Code: it keeps what it was asked as a session, where Claude Code would. */
const STAND_IN = `#!/bin/sh
for last; do :; done
read -r prompt
mkdir -p "$HOME/.claude/projects/p"
printf '{"type":"user","cwd":"%s","message":{"content":"%s"}}\\n' "$PWD" "$prompt" > "$HOME/.claude/projects/p/$last.jsonl"
echo "$@"
exit 7
`;

it('starts an agent that goes on after the command has ended, and finds its session', async () => {
  const { root, run, json } = await device();
  await mkdir(join(root, 'bin'));
  await writeFile(join(root, 'bin/claude'), STAND_IN);
  await chmod(join(root, 'bin/claude'), 0o755);
  const started = await json<{ id: string; sessionId: string }>('sessions', 'start', '--harness', 'claude-code', '--folder', root, '--prompt', 'Say hello', '--permission', 'edit');
  await expect.poll(() => json('sessions', 'runs'), { timeout: 10_000 }).toMatchObject([{ id: started.id, running: false, exitCode: 7 }]);
  expect(await json('sessions', 'list')).toMatchObject({ sessions: [{ harness: 'claude-code', id: started.sessionId, title: 'Say hello' }], problems: [] });
  expect(await run('sessions', 'output', '--run', started.id)).toContain('--permission-mode acceptEdits');
});

it('writes one setup into every harness, and takes it back', async () => {
  const { root, run, json } = await device();
  const home = join(root, 'home');
  const item = { kind: 'mcp-server', name: 'docs', server: { type: 'stdio', command: 'docs', args: ['serve'], env: { DOCS_TOKEN: '${DOCS_TOKEN}' } } };
  await run('setup', 'save', '--item', JSON.stringify(item));
  const { steps, problems } = await json<{ steps: { harness: string; standing: string }[]; problems: unknown[] }>('setup', 'apply');
  expect([steps.map((step) => step.standing), problems]).toEqual([['same', 'same', 'same', 'same'], []]);
  const files = ['.claude.json', '.codex/config.toml', '.copilot/mcp-config.json', '.config/opencode/opencode.json'];
  const read = () => Promise.all(files.map((file) => readFile(join(home, file), 'utf8')));
  expect((await read()).every((text) => text.includes('docs') && text.includes('DOCS_TOKEN'))).toBe(true);
  await run('setup', 'remove', '--kind', 'mcp-server', '--name', 'docs');
  await run('setup', 'apply');
  expect((await read()).some((text) => text.includes('docs'))).toBe(false);
});
