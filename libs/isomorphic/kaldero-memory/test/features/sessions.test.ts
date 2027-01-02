import { ownersAgent } from '@konjir/kaldero-core';
import { describe, expect, it } from 'bun:test';
import { startMemoryApp } from '../../src/index.ts';
import { scene, session } from './machine.ts';

describe('sessions', () => {
  it('lists the sessions of every harness together, the newest first', async () => {
    const { api, claude, codex } = await scene();
    claude.add(session('a', { updatedAt: 1 }));
    claude.add(session('c', { updatedAt: 3, folder: '/work/other' }));
    codex.add(session('b', { updatedAt: 2 }));
    expect((await api.sessions.list()).sessions.map((each) => [each.harness, each.id, each.run])).toEqual([
      ['claude-code', 'c', null],
      ['codex', 'b', null],
      ['claude-code', 'a', null],
    ]);
    expect((await api.sessions.list({ harness: 'claude-code', limit: 1 })).sessions.map((each) => each.id)).toEqual(['c']);
    expect((await api.sessions.list({ folder: '/work/app' })).sessions.map((each) => each.id)).toEqual(['b', 'a']);
  });

  it('still lists the others when one harness can’t be read', async () => {
    const { api, claude, codex } = await scene();
    codex.add(session('b'));
    Object.assign(claude, { sessions: () => Promise.reject(new Error('broken')) });
    const { sessions, problems } = await api.sessions.list();
    expect(sessions.map((each) => each.id)).toEqual(['b']);
    expect(problems).toEqual([{ harness: 'claude-code', message: 'Memory claude-code’s sessions could not be read.' }]);
  });

  it('gives the newest entries of a session, and the command that opens it in its harness', async () => {
    const { api, claude } = await scene();
    claude.add(session('a', { folder: "/work/it's here" }));
    const got = await api.sessions.get({ harness: 'claude-code', id: 'a', last: 1 });
    expect(got.entries.map((entry) => entry.text)).toEqual(['The page is there. The test is next.']);
    expect(got.earlier).toBe(2);
    expect(got.openWith).toBe(String.raw`cd '/work/it'\''s here' && memory-claude-code a`);
    await expect(api.sessions.get({ harness: 'codex', id: 'a' })).rejects.toThrow('has no session a');
  });

  it('starts an agent, follows it to its session, and stops it', async () => {
    const { api, codex, started } = await scene();
    const run = await api.sessions.start({ harness: 'codex', folder: '/work/app', prompt: 'Do it' });
    expect(run).toMatchObject({ harness: 'codex', folder: '/work/app', running: true, exitCode: null });
    expect(started.map(({ args, input }) => [args[0], args.at(-1), input])).toEqual([['read', 'new', 'Do it']]);
    codex.add(session(run.sessionId ?? ''));
    expect((await api.sessions.list()).sessions[0]?.run).toBe(run.id);
    expect(await api.sessions.output({ run: run.id })).toContain('session=');

    // One agent at a time in a session.
    await expect(api.sessions.send({ harness: 'codex', id: run.sessionId ?? '', prompt: 'More' })).rejects.toThrow('already working');
    await api.sessions.stop({ run: run.id });
    expect((await api.sessions.runs()).map((each) => each.running)).toEqual([false]);
    await api.sessions.send({ harness: 'codex', id: run.sessionId ?? '', prompt: 'More', permission: 'edit' });
    expect(started.at(-1)).toMatchObject({ args: ['edit', run.sessionId, 'again'], input: 'More', folder: '/work/app' });
  });

  it('hands a session to another harness with a note of what was asked, done and said', async () => {
    const { api, claude, started } = await scene();
    claude.add(session('a'));
    const note = await api.sessions.handoffNote({ harness: 'claude-code', id: 'a', next: 'Write the test.' });
    expect(note.startsWith('Carry on with: Title of a\n\n')).toBe(true);
    for (const part of ['Memory claude-code', '> Add a login page.\n> Keep it small.', '> The page is there. The test is next.', '- /work/app/login.ts', '/home/me/a.jsonl', 'Write the test.']) expect(note).toContain(part);
    const run = await api.sessions.handOff({ harness: 'claude-code', id: 'a', to: 'codex', next: 'Write the test.', permission: 'edit' });
    expect(run).toMatchObject({ harness: 'codex', folder: '/work/app' });
    expect(started).toMatchObject([{ program: 'memory-codex', input: note, args: ['edit', run.sessionId, 'new'] }]);
  });

  it('keeps a note short, however long the session was', async () => {
    const { api, claude } = await scene();
    const entries = Array.from({ length: 300 }, (_, index) => ({ from: index % 2 === 0 ? ('person' as const) : ('agent' as const), text: `${index} ${'word '.repeat(2_000)}`, at: null, files: [`/f/${index}`] }));
    claude.add(session('a', { entries }));
    const note = await api.sessions.handoffNote({ harness: 'claude-code', id: 'a' });
    expect(note.length).toBeLessThan(15_000);
    for (const part of ['> 0 word', '> 299 word', '- /f/299', '- and 260 more']) expect(note).toContain(part);
    expect(note).not.toContain('- /f/0\n');
  });

  it('lets an agent start another, but never with no limits', async () => {
    const { handle, started } = await scene();
    const input = { harness: 'codex', folder: '/work/app', prompt: 'Do it' };
    expect(await handle('sessions.start', { ...input, permission: 'edit' }, ownersAgent)).toMatchObject({ ok: true });
    expect(await handle('sessions.start', { ...input, permission: 'full' }, ownersAgent)).toMatchObject({ ok: false, error: { code: 'invalid-input' } });
    for (const method of ['sessions.startAs', 'sessions.sendAs', 'sessions.handOffAs', 'setup.save', 'setup.apply', 'setup.keep', 'setup.replace', 'setup.remove']) expect(await handle(method, { ...input, permission: 'full' }, ownersAgent)).toMatchObject({ ok: false });
    expect(started).toHaveLength(1);
  });

  it('says where to go when this copy of the app can’t reach the machine', async () => {
    const { api } = await startMemoryApp();
    expect(await api.sessions.list()).toEqual({ sessions: [], problems: [] });
    expect(await api.sessions.harnesses()).toEqual([]);
    await expect(api.sessions.start({ harness: 'codex', folder: '/work', prompt: 'x' })).rejects.toThrow('Use the desktop app');
  });
});
