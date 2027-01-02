import { canonical, type Harness, type Permission, type SetupItem } from '@konjir/kaldero-core';
import type { Factory, TestApi } from './test-api.ts';

export interface HarnessWorld {
  /** A harness that was used once, and has no settings yet. */
  readonly harness: Harness;
  /** The session it has. The person asked `asked`, the agent wrote the file `wrote`, and then said `answered`. */
  readonly session: { readonly id: string; readonly folder: string; readonly asked: string; readonly wrote: string; readonly answered: string };
  /** The same harness where it was never used. */
  readonly unused: Harness;
}

const skill: SetupItem = {
  kind: 'skill',
  name: 'tidy-up',
  text: '---\nname: tidy-up\ndescription: Use when a file is untidy.\nlicense: MIT\n---\n\n# Tidy up\n\nRun `scripts/tidy.sh`.\n',
  files: { 'scripts/tidy.sh': { text: '#!/bin/sh\necho tidy\n', executable: true }, 'notes/más.md': { text: 'línea\r\n', executable: false } },
};
const local: SetupItem = { kind: 'mcp-server', name: 'docs', server: { type: 'stdio', command: 'npx', args: ['-y', 'docs server', '--flag'], env: { LEVEL: 'high', DOCS_TOKEN: '${DOCS_TOKEN}' } } };
const remote: SetupItem = { kind: 'mcp-server', name: 'Issues_2', server: { type: 'http', url: 'https://example.com/mcp', headers: { 'X-Team': 'core', 'X-Key': '${ISSUES_KEY}', Authorization: 'Bearer ${ISSUES_TOKEN}' } } };
const agent: SetupItem = { kind: 'agent', name: 'reviewer', description: 'Use for "reviews": careful ones.', instructions: 'Read the diff.\n\n---\n\nSay what is """wrong""" \\ first.' };
const items: readonly SetupItem[] = [skill, local, remote, agent];

/** Two versions of the same kind and name. */
const later: readonly SetupItem[] = [
  { ...skill, text: skill.text.replace('untidy', 'a mess'), files: {} },
  { kind: 'mcp-server', name: 'docs', server: { type: 'http', url: 'https://example.com/docs', headers: {} } },
  { ...agent, instructions: 'Read it twice.' },
];

const texts = (all: readonly (SetupItem | null)[]): string[] => all.map((each) => (each === null ? 'null' : canonical(each))).toSorted();

const has = async (harness: Harness): Promise<string[]> => texts((await harness.setup()).map((entry) => entry.item));

export function harnessContract(make: Factory<HarnessWorld>, { describe, it, expect }: TestApi): void {
  describe('Harness contract', () => {
    it('lists its session, and tells what was said and done in it', async () => {
      const { harness, session } = await make();
      const listed = await harness.sessions(10);
      expect(listed.map(({ id, folder }) => ({ id, folder }))).toEqual([{ id: session.id, folder: session.folder }]);
      expect(listed.every(({ title, updatedAt }) => title !== '' && updatedAt > 1_600_000_000_000)).toBe(true);

      const whole = await harness.session(session.id);
      const said = whole?.entries.filter((entry) => entry.from !== 'tool').map(({ from, text }) => ({ from, text }));
      expect(said).toEqual([
        { from: 'person', text: session.asked },
        { from: 'agent', text: session.answered },
      ]);
      expect(whole?.entries.flatMap((entry) => entry.files)).toEqual([session.wrote]);
      expect(whole?.entries.map((entry) => entry.from)).toEqual(['person', 'tool', 'agent']);
      expect([whole?.id, whole?.folder, whole?.source !== '']).toEqual([session.id, session.folder, true]);
    });

    it('has nothing where it was never used, and no session by an ID it doesn’t have', async () => {
      const { harness, unused } = await make();
      expect(await unused.sessions(10)).toEqual([]);
      expect(await unused.setup()).toEqual([]);
      expect(await unused.session('none')).toBe(null);
      for (const id of ['none', '../up', '']) expect(await harness.session(id)).toBe(null);
      expect(await harness.sessions(0)).toEqual([]);
    });

    it('reads back every item as it was written, and knows it for its own', async () => {
      const { harness } = await make();
      expect(items.map((item) => harness.cannot(item))).toEqual(items.map(() => null));
      for (const item of items) await harness.write(item);
      expect(await has(harness)).toEqual(texts(items));
      expect((await harness.setup()).map((entry) => (entry.item === null ? entry.why : entry.only))).toEqual(items.map(() => []));
    });

    it('replaces an item whole, and removes only the one that is named', async () => {
      const { harness } = await make();
      for (const item of [...items, ...later]) await harness.write(item);
      expect(await has(harness)).toEqual(texts([...later, remote]));
      for (const { kind, name } of later) await harness.remove(kind, name);
      expect(await has(harness)).toEqual(texts([remote]));
      await harness.remove('skill', 'not-there');
      await harness.remove('agent', 'not-there');
      await harness.remove('mcp-server', 'not-there');
      expect(await has(harness)).toEqual(texts([remote]));
    });

    it('starts and goes on with a session, and never puts the prompt among the arguments', async () => {
      const { harness, session } = await make();
      const prompt = '--help me';
      const commands = (['read', 'edit', 'full'] as readonly Permission[]).flatMap((permission) => [null, session.id].map((sessionId) => harness.launch({ sessionId, newId: 'new-id', folder: session.folder, prompt, permission, model: 'some-model' })));
      for (const { program, args, input, folder } of commands) {
        expect([program, input, folder]).toEqual([harness.program, prompt, session.folder]);
        expect(args.some((each) => each.includes(prompt))).toBe(false);
        expect(args.some((each) => each.includes('some-model'))).toBe(true);
      }
      // Each permission is a command of its own.
      expect(new Set(commands.map(({ args, env }) => JSON.stringify([args, env]))).size).toBe(6);
      for (const going of commands.filter((_, index) => index % 2 === 1)) expect([going.sessionId, going.args.some((each) => each.includes(session.id))]).toEqual([session.id, true]);
      expect(harness.openCommand(session)[0]).toBe(harness.program);
      expect(harness.openCommand(session).some((each) => each.includes(session.id))).toBe(true);
      expect(harness.sessionIdIn('nothing yet')).toBe(null);
    });
  });
}
