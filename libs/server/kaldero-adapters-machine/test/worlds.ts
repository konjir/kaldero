import type { HarnessWorld } from '@konjir/kaldero-contracts';
import type { Harness } from '@konjir/kaldero-core';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll } from 'vitest';
import type { Person } from '../src/index.ts';

// The sessions in `fixtures` were written by the real programs, talking to a stand-in model:
// Claude Code 2.1.358, Codex 0.180.0 and Copilot 1.0.129. Long text is cut, and Codex's one
// command was made the patch it would have sent. OpenCode 1.19.6 keeps a database, made here.
const folders: string[] = [];
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));

/** An empty folder that belongs to one test. */
export async function emptyFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'kaldero-machine-'));
  folders.push(folder);
  return folder;
}

export const person = async (): Promise<Person> => ({ home: await emptyFolder(), env: {} });

const said = { folder: '/work/project', asked: 'Make a file called made.txt', wrote: '/work/project/made.txt', answered: 'All done: made.txt is there.' };

export const ids = { 'claude-code': '5fd82e2b-56f0-4fd2-99b0-a06427b9c856', codex: '01a2d4a9-e932-7f81-9496-d56d07868c1a', copilot: '1e978b38-443f-4c63-9fa6-af39d96e03e9', opencode: 'ses_d2b56128cffed5mgN4M1hHmI60' };

async function place(fixture: string, path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await copyFile(new URL(`fixtures/${fixture}`, import.meta.url), path);
}

/** Puts one session where each harness would have kept it. */
export const used = {
  'claude-code': ({ home }: Person) => place('claude-code.jsonl', join(home, '.claude/projects/-work-project', `${ids['claude-code']}.jsonl`)),
  codex: ({ home }: Person) => place('codex.jsonl', join(home, '.codex/sessions/2027/01/02', `rollout-2027-01-02T04-30-34-${ids.codex}.jsonl`)),
  async copilot({ home }: Person) {
    const folder = join(home, '.copilot/session-state', ids.copilot);
    await place('copilot.jsonl', join(folder, 'events.jsonl'));
    await place('copilot.yaml', join(folder, 'workspace.yaml'));
  },
  async opencode({ home }: Person) {
    const folder = join(home, '.local/share/opencode');
    await mkdir(folder, { recursive: true });
    const db = new DatabaseSync(join(folder, 'opencode.db'));
    db.exec(await readFile(new URL('fixtures/opencode.sql', import.meta.url), 'utf8'));
    db.close();
  },
};

/** The world `harnessContract` asks for. */
export async function worldOf(make: (person: Person) => Harness): Promise<HarnessWorld> {
  const someone = await person();
  const harness = make(someone);
  await used[harness.id](someone);
  return { harness, session: { id: ids[harness.id], ...said }, unused: make(await person()) };
}
