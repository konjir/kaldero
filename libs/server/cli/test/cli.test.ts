import { createHandler, storageMethods, type Reply } from '@starter/client-api';
import { PortError, type StorageApi } from '@starter/core';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { runCli } from '../src/index.ts';

const status = { persistent: true, usedBytes: 10, availableBytes: null, spaceId: 'home', deviceId: 'laptop', writable: true };

/** The smallest API there is: the storage use cases, which every app has. */
function fakeApi(calls: unknown[][]): { storage: StorageApi } {
  return {
    storage: {
      status: () => Promise.resolve(status),
      persist: () => Promise.reject(new PortError('unavailable', 'The disk is not there.')),
      exportData: () => Promise.resolve(Uint8Array.of(1, 2, 3)),
      importData(file) {
        calls.push([file]);
        return Promise.resolve({ changes: file.byteLength, blobs: 0, held: 0, switchedSpace: false });
      },
    },
  };
}

const folder = await mkdtemp(join(tmpdir(), 'cli-'));
afterAll(() => rm(folder, { recursive: true, force: true }));

/** Runs the command line as a person typing would, and collects what it wrote. */
async function run(argv: string[], { terminal = false } = {}) {
  const calls: unknown[][] = [];
  const called: string[] = [];
  const handle = createHandler<{ storage: StorageApi }>(storageMethods, fakeApi(calls));
  const written = { out: [] as (string | Uint8Array)[], err: [] as (string | Uint8Array)[] };
  const code = await runCli({
    name: 'notes',
    description: 'Notes: a local-first app.',
    methods: storageMethods,
    call(method, args): Promise<Reply> {
      called.push(method);
      return handle(method, args);
    },
    argv,
    stdout: { write: (data) => written.out.push(data), isTTY: terminal },
    stderr: { write: (data) => written.err.push(data) },
  });
  return { code, out: written.out, err: written.err.join(''), calls, called };
}

describe('the command line', () => {
  it('has a command for every method of the API, and lists them', async () => {
    for (const argv of [[], ['help'], ['--help'], ['storage', 'status', '-h']]) {
      const { code, out, called } = await run(argv);
      expect(code).toBe(0);
      expect(out.join('')).toContain('Usage: notes <group> <command>');
      for (const command of ['notes storage status', 'notes storage persist', 'notes storage export-data', 'notes storage import-data']) expect(out.join('')).toContain(command);
      expect(called).toEqual([]);
    }
  });

  it('prints what a command gives, as JSON', async () => {
    const { code, out, err } = await run(['storage', 'status']);
    expect([code, err]).toEqual([0, '']);
    expect(JSON.parse(out.join(''))).toEqual(status);
  });

  it('says what went wrong and fails, when the API does', async () => {
    const { code, out, err } = await run(['storage', 'persist']);
    expect({ code, out, err }).toEqual({ code: 1, out: [], err: 'The disk is not there.\n' });
  });

  it('reads the bytes of a file for an argument that starts with @', async () => {
    const file = join(folder, 'backup.export');
    await writeFile(file, Uint8Array.of(7, 8, 9, 10));
    const { code, out, calls } = await run(['storage', 'import-data', `@${file}`]);
    expect(code).toBe(0);
    expect(JSON.parse(out.join(''))).toEqual({ changes: 4, blobs: 0, held: 0, switchedSpace: false });
    expect(calls.map(([bytes]) => Array.from(bytes as Uint8Array))).toEqual([[7, 8, 9, 10]]);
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

  it('runs nothing for a command it does not have, an option it does not know or a file that is not there', async () => {
    for (const [argv, message] of [
      [['storage', 'drop'], 'There is no command "storage drop". Run "notes help" for the list.\n'],
      [['storage'], 'There is no command "storage". Run "notes help" for the list.\n'],
      [['constructor', 'constructor'], 'There is no command "constructor constructor". Run "notes help" for the list.\n'],
      [['storage', 'import-data', `@${join(folder, 'missing')}`], `The file ${join(folder, 'missing')} can’t be read.\n`],
    ] as const) {
      const { code, out, err, called } = await run([...argv]);
      expect({ code, out, err, called }).toEqual({ code: 2, out: [], err: message, called: [] });
    }
    const unknown = await run(['storage', 'status', '--force']);
    expect([unknown.code, unknown.called]).toEqual([2, []]);
  });

  it('leaves the checking of arguments to the API, and passes on what it says', async () => {
    const { code, err, calls } = await run(['storage', 'import-data', 'not bytes']);
    expect({ code, err, calls }).toEqual({ code: 1, err: 'The arguments of storage.importData are not valid.\n', calls: [] });
  });
});
