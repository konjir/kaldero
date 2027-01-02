import { canonical, setupItemDefinition, type SetupItem } from '@konjir/kaldero-core';
import { assertUpcasters } from '@konjir/sync';
import { describe, expect, it } from 'bun:test';
import { startMemoryApp } from '../../src/index.ts';
import { scene, type Scene } from './machine.ts';

const agent = (name: string, instructions = 'Look closely.'): SetupItem => ({ kind: 'agent', name, description: 'Reviews.', instructions });
const server = (fields: object): SetupItem => ({ kind: 'mcp-server', name: 'docs', server: { type: 'stdio', command: 'docs', args: [], env: {}, ...fields } as never });
const standings = async ({ api }: Scene): Promise<string[]> => (await api.setup.status()).steps.map((step) => `${step.harness} ${step.name} ${step.standing}`).toSorted();
const inClaude = async ({ claude }: Scene): Promise<(SetupItem | null)[]> => (await claude.setup()).map((entry) => entry.item);

describe('the shared setup', () => {
  it('writes an item into every harness, and its changes and removal after it', async () => {
    const here = await scene();
    await here.api.setup.save({ item: agent('reviewer') });
    expect(await standings(here)).toEqual(['claude-code reviewer add', 'codex reviewer add']);
    expect(await inClaude(here)).toEqual([]);
    await here.api.setup.apply();
    expect(await standings(here)).toEqual(['claude-code reviewer same', 'codex reviewer same']);

    await here.api.setup.save({ item: agent('reviewer', 'Look twice.') });
    expect(await standings(here)).toEqual(['claude-code reviewer update', 'codex reviewer update']);
    await here.api.setup.apply();
    expect(await inClaude(here)).toEqual([agent('reviewer', 'Look twice.')]);

    await here.api.setup.remove({ kind: 'agent', name: 'reviewer' });
    expect(await standings(here)).toEqual(['claude-code reviewer remove', 'codex reviewer remove']);
    expect((await here.api.setup.apply()).steps).toEqual([]);
    expect(await inClaude(here)).toEqual([]);

    // A name can be used again.
    await expect(here.api.setup.remove({ kind: 'agent', name: 'reviewer' })).rejects.toThrow('not in the shared setup');
    await here.api.setup.save({ item: agent('reviewer') });
    await here.api.setup.apply();
    expect(await inClaude(here)).toEqual([agent('reviewer')]);
  });

  it('never touches what it didn’t write, and takes it in when asked', async () => {
    const here = await scene();
    here.claude.put({ kind: 'agent', name: 'mine', item: agent('mine'), only: ['model'] });
    await here.api.setup.apply();
    const [step] = (await here.api.setup.status()).steps;
    expect(step).toMatchObject({ standing: 'theirs', why: 'Only this harness knows these of its settings: model.' });
    expect(await inClaude(here)).toEqual([agent('mine')]);

    await here.api.setup.keep({ harness: 'claude-code', kind: 'agent', name: 'mine' });
    expect(await standings(here)).toEqual(['claude-code mine same', 'codex mine add']);
  });

  it('asks about what was changed by hand, and does what it is told', async () => {
    const here = await scene();
    await here.api.setup.save({ item: agent('reviewer') });
    await here.api.setup.apply();
    here.claude.put({ kind: 'agent', name: 'reviewer', item: agent('reviewer', 'By hand.'), only: [] });
    await here.codex.remove('agent', 'reviewer');
    await here.api.setup.apply();
    expect(await standings(here)).toEqual(['claude-code reviewer changed', 'codex reviewer changed']);
    expect(await inClaude(here)).toEqual([agent('reviewer', 'By hand.')]);

    await here.api.setup.replace({ harness: 'codex', kind: 'agent', name: 'reviewer' });
    await here.api.setup.keep({ harness: 'claude-code', kind: 'agent', name: 'reviewer' });
    expect(await standings(here)).toEqual(['claude-code reviewer same', 'codex reviewer update']);

    // Changed by hand and then removed here: it is the person's now, and stays.
    here.claude.put({ kind: 'agent', name: 'reviewer', item: agent('reviewer', 'Again.'), only: [] });
    await here.api.setup.remove({ kind: 'agent', name: 'reviewer' });
    await here.api.setup.apply();
    expect(await inClaude(here)).toEqual([agent('reviewer', 'Again.')]);
  });

  it('says what a harness can’t have, and takes back what it can have no longer', async () => {
    const here = await scene();
    await here.api.setup.save({ item: agent('no-codex') });
    await here.api.setup.save({ item: agent('claude-only'), off: ['codex'] });
    const { steps } = await here.api.setup.apply();
    expect(steps.filter((step) => step.harness === 'codex')).toEqual([{ harness: 'codex', id: 'agent/no-codex', kind: 'agent', name: 'no-codex', standing: 'unsupported', why: 'Codex can’t have this.' }]);
    await here.api.setup.save({ item: agent('claude-only'), off: ['codex', 'claude-code'] });
    await here.api.setup.apply();
    expect((await inClaude(here)).map((item) => item?.name)).toEqual(['no-codex']);
    // Saving again without saying where keeps where it goes.
    await here.api.setup.save({ item: agent('claude-only', 'Changed.') });
    expect((await here.api.setup.list()).find((each) => each.item.name === 'claude-only')?.off).toEqual(['claude-code', 'codex']);
  });

  it('goes on with the others when one item or one harness fails', async () => {
    const here = await scene();
    await here.api.setup.save({ item: agent('reviewer') });
    Object.assign(here.claude, { write: () => Promise.reject(new Error('disk')) });
    const { problems } = await here.api.setup.apply();
    expect(problems).toEqual([{ harness: 'claude-code', message: 'reviewer: it could not be written.' }]);
    expect(await standings(here)).toEqual(['claude-code reviewer add', 'codex reviewer same']);
  });

  it('refuses a secret, and names the variables each machine needs', async () => {
    const { api } = await startMemoryApp();
    for (const fields of [{ env: { API_TOKEN: 'abc' } }, { env: { X: 'sk-abcdefghijklmnop' } }, { args: ['--key', 'ghp_0123456789abcdef'] }, { type: 'http', url: 'https://x', command: undefined, args: undefined, env: undefined, headers: { authorization: 'Bearer abc' } }])
      await expect(api.setup.save({ item: server(fields) })).rejects.toMatchObject({ code: 'invalid-input' });
    await api.setup.save({ item: server({ env: { API_TOKEN: '${DOCS_TOKEN}', LEVEL: 'high' }, args: ['${HOME}/docs'] }) });
    expect((await api.setup.list()).map((each) => each.variables)).toEqual([['DOCS_TOKEN', 'HOME']]);
  });

  it('refuses a name or a file that could lead out of a skill’s folder', async () => {
    const { api } = await startMemoryApp();
    const text = '---\nname: x\ndescription: Use it.\n---\nBody\n';
    const skill = (name: string, files: object = {}): SetupItem => ({ kind: 'skill', name, text, files: files as never });
    const file = { text: '', executable: false };
    for (const item of [skill('../x'), skill('A'), skill('x', { '../y': file }), skill('x', { '/y': file }), skill('x', { 'a//b': file }), skill('x', { 'SKILL.md': file }), skill('x', { 'a\\..\\b': file })]) await expect(api.setup.save({ item })).rejects.toMatchObject({ code: 'invalid-input' });
    await expect(api.setup.save({ item: { ...skill('x'), text: 'no header' } as never })).rejects.toMatchObject({ code: 'invalid-input' });
    await api.setup.save({ item: skill('x', { 'scripts/a.sh': file }) });
  });

  it('makes one item of the same item made on two devices', async () => {
    const [first, second] = [await startMemoryApp(), await startMemoryApp()];
    await first.api.setup.save({ item: agent('reviewer', 'One.') });
    await second.api.storage.importData({ file: await first.api.storage.exportData() });
    await second.api.setup.save({ item: agent('reviewer', 'Two.') });
    await first.api.storage.importData({ file: await second.api.storage.exportData() });
    expect((await first.api.setup.list()).map(({ item }) => canonical(item))).toEqual([canonical(agent('reviewer', 'Two.'))]);
  });

  it('has an upcaster for every older schema version', () => {
    expect(() => assertUpcasters(setupItemDefinition)).not.toThrow();
  });
});
