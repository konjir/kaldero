import { compose, methodsOf } from '@konjir/client-api';
import { bytes, defineModule, deviceOwner, method, PortError } from '@konjir/core';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { runCli } from '../src/index.ts';

const status = { persistent: true, usedBytes: 10, availableBytes: null, spaceId: 'home', deviceId: 'laptop', writable: true };
const nothing = z.strictObject({});

/** A small app: one module with methods of every kind the command line meets. */
const modules = {
  storage: defineModule({
    status: method({ description: 'Says how the storage is.', input: nothing, run: async () => status }),
    persist: method({ description: 'Asks to keep the data.', input: nothing, run: () => Promise.reject(new PortError('unavailable', 'The disk is not there.')) }),
    exportData: method({ description: 'Gives everything as one file.', input: nothing, run: async () => Uint8Array.of(1, 2, 3) }),
    importData: method({ description: 'Adds the data of a file.', input: z.strictObject({ file: bytes }), run: async (_needs, { file }) => ({ bytes: Array.from(file) }) }),
  }),
  shoppingItems: defineModule({
    create: method({
      description: 'Adds an item to the list.',
      input: z.strictObject({ title: z.string(), amount: z.number().optional(), dueDate: z.string().optional(), done: z.boolean().optional(), tags: z.array(z.string()).optional() }),
      run: async (_needs, input) => input,
    }),
  }),
};

const folder = await mkdtemp(join(tmpdir(), 'cli-'));
afterAll(() => rm(folder, { recursive: true, force: true }));

/** Runs the command line as a person typing would, and collects what it wrote. */
async function run(argv: string[], { terminal = false } = {}) {
  const called: string[] = [];
  const handle = compose(modules, {});
  const written = { out: [] as (string | Uint8Array)[], err: [] as (string | Uint8Array)[] };
  const code = await runCli({
    name: 'notes',
    description: 'Notes: a local-first app.',
    methods: methodsOf(modules),
    call(name, input) {
      called.push(name);
      return handle(name, input, deviceOwner);
    },
    argv,
    stdout: { write: (data) => written.out.push(data), isTTY: terminal },
    stderr: { write: (data) => written.err.push(data) },
  });
  return { code, out: written.out, err: written.err.join(''), called };
}

describe('the command line', () => {
  it('has a command for every method, and lists each with what it does and what it takes', async () => {
    for (const argv of [[], ['help'], ['--help'], ['storage', 'status', '-h']]) {
      const { code, out, called } = await run(argv);
      expect(code).toBe(0);
      const help = out.join('');
      expect(help).toContain('Usage: notes <module> <command>');
      for (const line of [
        '  notes storage status\n      Says how the storage is.',
        '  notes storage persist\n',
        '  notes storage export-data\n',
        '  notes storage import-data --file <json|@file>\n      Adds the data of a file.',
        '  notes shopping-items create --title <text> [--amount <number>] [--due-date <text>] [--done <true|false>] [--tags <json|@file>]\n      Adds an item to the list.',
      ])
        expect(help).toContain(line);
      expect(called).toEqual([]);
    }
  });

  it('prints what a command gives, as JSON', async () => {
    const { code, out, err } = await run(['storage', 'status']);
    expect([code, err]).toEqual([0, '']);
    expect(JSON.parse(out.join(''))).toEqual(status);
  });

  it('gives each field what was typed for it: text as it is, anything else as JSON', async () => {
    const { code, out } = await run(['shopping-items', 'create', '--title', '42', '--amount', '2.5', '--due-date', 'tomorrow', '--done', 'true', '--tags', '["a","b"]']);
    expect(code).toBe(0);
    expect(JSON.parse(out.join(''))).toEqual({ title: '42', amount: 2.5, dueDate: 'tomorrow', done: true, tags: ['a', 'b'] });
    // Text that begins with @ is still text.
    expect(JSON.parse((await run(['shopping-items', 'create', '--title=@home'])).out.join(''))).toEqual({ title: '@home' });
  });

  it('says what went wrong and fails, when the app does', async () => {
    const { code, out, err } = await run(['storage', 'persist']);
    expect({ code, out, err }).toEqual({ code: 1, out: [], err: 'The disk is not there.\n' });
  });

  it('reads the bytes of a file for a value that starts with @', async () => {
    const file = join(folder, 'backup.export');
    await writeFile(file, Uint8Array.of(7, 8, 9, 10));
    const { code, out } = await run(['storage', 'import-data', '--file', `@${file}`]);
    expect(code).toBe(0);
    expect(JSON.parse(out.join(''))).toEqual({ bytes: [7, 8, 9, 10] });
  });

  it('writes bytes to a file, or to standard output when that is not a terminal', async () => {
    const file = join(folder, 'out.export');
    expect((await run(['storage', 'export-data', '--out', file])).out).toEqual([]);
    expect(Array.from(await readFile(file))).toEqual([1, 2, 3]);

    const piped = await run(['storage', 'export-data']);
    expect(piped.out.map((data) => Array.from(data as Uint8Array))).toEqual([[1, 2, 3]]);

    const shown = await run(['storage', 'export-data'], { terminal: true });
    expect([shown.code, shown.out, shown.err]).toEqual([2, [], 'This command gives bytes. Add --out <file>, or send the output to a file or a program.\n']);
  });

  it('writes any other result to the file that --out names', async () => {
    const file = join(folder, 'status.json');
    expect((await run(['storage', 'status', '-o', file])).out).toEqual([]);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(status);
  });

  it('runs nothing for a command it does not have, a field the command does not take or a file that is not there', async () => {
    for (const [argv, message] of [
      [['storage', 'drop'], 'There is no command "storage drop". Run "notes help" for the list.\n'],
      [['storage'], 'There is no command "storage". Run "notes help" for the list.\n'],
      [['constructor', 'constructor'], 'There is no command "constructor constructor". Run "notes help" for the list.\n'],
      [['storage', 'import-data', '--file', `@${join(folder, 'missing')}`], `The file ${join(folder, 'missing')} can’t be read.\n`],
    ] as const) {
      const { code, out, err, called } = await run([...argv]);
      expect({ code, out, err, called }).toEqual({ code: 2, out: [], err: message, called: [] });
    }
    for (const argv of [['storage', 'status', '--force'], ['storage', 'status', 'extra'], ['shopping-items', 'create', '--title']]) {
      const unknown = await run(argv);
      expect([unknown.code, unknown.out, unknown.called]).toEqual([2, [], []]);
    }
  });

  it('leaves the checking of the input to the app, and passes on what it says', async () => {
    expect(await run(['storage', 'import-data', '--file', 'not bytes'])).toMatchObject({ code: 1, err: 'The input of storage.importData is not valid: file.\n' });
    expect(await run(['shopping-items', 'create', '--amount', 'lots'])).toMatchObject({ code: 1, err: 'The input of shoppingItems.create is not valid: title, amount.\n' });
  });
});
