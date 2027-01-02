import { PortError, z } from '@konjir/core';
import type { ProgramRun, Programs } from '@konjir/kaldero-core';
import { execFile, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdir, open, rm, stat, writeFile } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { Environment } from './environment.ts';
import { fileError, namesIn, readText } from './files.ts';

const execute = promisify(execFile);
const WINDOWS = process.platform === 'win32';
/** As much as is given of what a program printed: its beginning, which names the session, and its end, which says how it went. */
const HEAD_BYTES = 64_000;
const TAIL_BYTES = 200_000;
const KEPT_RUNS = 200;
const GRACE_MS = 3_000;

const shape = z.object({
  note: z.string(),
  startedAt: z.number(),
  pid: z.number().int().positive(),
  /** When the system says the process began. A number is used again once its process has ended, and this tells the two apart. */
  born: z.string().nullable(),
});
type Kept = z.infer<typeof shape>;

/** When each of these processes began, by number. One that ended isn't there, nor is one that only waits to be cleared away. */
async function alive(pids: readonly number[]): Promise<Map<number, string>> {
  if (pids.length === 0) return new Map();
  if (WINDOWS) return new Map(pids.filter((pid) => isThere(pid)).map((pid) => [pid, '']));
  // `ps` fails when none of them is there, and still says so in its output.
  const { stdout } = await execute('ps', ['-o', 'pid=,stat=,lstart=', '-p', pids.join(',')], { env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' } }).catch((error: { stdout?: string }) => ({ stdout: error.stdout ?? '' }));
  return new Map(
    stdout.split('\n').flatMap((line): [number, string][] => {
      const [, pid, state, born] = /^\s*(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line) ?? [];
      return pid === undefined || state === undefined || born === undefined || state.startsWith('Z') ? [] : [[Number(pid), born]];
    }),
  );
}

function isThere(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const fail = (error: unknown): never => {
  throw fileError(error, 'What Kaldero keeps about its agents');
};

/**
 * Runs a program and keeps its exit code in a file, whether or not the app is still there to
 * see it end. It waits for the program through a request to stop, so that the two end together.
 * One that a signal ended has no code.
 */
const KEEPER = `trap : TERM INT HUP
kept=$1; shift
"$@"
code=$?
if [ "$code" -gt 128 ] && [ "$code" -lt 166 ]; then code=; fi
printf %s "$code" > "$kept.part" && mv "$kept.part" "$kept"`;
/**
 * On Linux, Electron's open files are passed on to whatever it starts. An agent that outlives the
 * app would hold them: its window's connection, its locks. Only Bash can close every one of them.
 */
const CLOSED = 'for fd in /proc/self/fd/*; do fd=${fd##*/}; if ((fd > 2)); then eval "exec $fd>&-"; fi; done 2>/dev/null';
const BASH = '/bin/bash';

/** What to start so that a program runs as it should, and its exit code is kept in the file `exit`. */
async function keeping(exit: string, program: string, args: readonly string[]): Promise<[string, string[]]> {
  if (WINDOWS) return [program, [...args]];
  const closes = process.platform === 'linux' && process.versions['electron'] !== undefined && (await access(BASH, constants.X_OK).then(() => true, () => false));
  return closes ? [BASH, ['-c', `${CLOSED}\n${KEEPER}`, 'kaldero', exit, program, ...args]] : ['/bin/sh', ['-c', KEEPER, 'kaldero', exit, program, ...args]];
}

/**
 * Programs as processes of their own, which go on when this one ends. What is known of each is
 * in a folder under `folder`, so that whichever copy of the app looks next finds it. Only the
 * person can read those: they hold what was asked of the agents.
 */
export function processPrograms(folder: string, environment: () => Promise<Environment>): Programs {
  const folderOf = (id: string): string => {
    if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(id)) throw new PortError('invalid', 'This is not a run’s ID.');
    return join(folder, id);
  };

  async function find(program: string): Promise<string | null> {
    const { PATH = '', PATHEXT = '.EXE;.CMD' } = await environment();
    const places = isAbsolute(program) ? [program] : PATH.split(delimiter).filter((each) => each !== '').map((each) => join(each, program));
    for (const place of WINDOWS ? places.flatMap((each) => PATHEXT.split(';').map((ending) => each + ending.toLowerCase())) : places) {
      const fits = await access(place, constants.X_OK).then(() => stat(place)).then((info) => info.isFile(), () => false);
      if (fits) return place;
    }
    return null;
  }

  async function kept(id: string): Promise<(Kept & { exitCode: number | null; ended: boolean }) | null> {
    const [text, exit] = await Promise.all([readText(join(folderOf(id), 'run.json')), readText(join(folderOf(id), 'exit'))]);
    if (text === null) return null;
    try {
      return { ...shape.parse(JSON.parse(text)), ended: exit !== null, exitCode: exit === null || exit === '' ? null : Number(exit) };
    } catch {
      return null;
    }
  }

  async function runs(ids: readonly string[]): Promise<(ProgramRun & { pid: number })[]> {
    const all = await Promise.all(ids.map(async (id) => ({ id, run: await kept(id) })));
    const there = all.flatMap(({ id, run }) => (run === null ? [] : [{ id, ...run }]));
    const living = await alive(there.filter((run) => !run.ended).map((run) => run.pid));
    return there.map(({ id, note, startedAt, pid, born, ended, exitCode }) => ({ id, note, startedAt, pid, running: !ended && living.has(pid) && (born === null || living.get(pid) === born), exitCode }));
  }

  const ids = async (): Promise<string[]> => (await namesIn(folder)).filter((name) => !name.startsWith('.'));
  const all = async (): Promise<(ProgramRun & { pid: number })[]> => (await runs(await ids())).toSorted((a, b) => b.startedAt - a.startedAt || (a.id < b.id ? 1 : -1));

  return {
    has: async (program) => (await find(program)) !== null,

    async start(id, { program, args, input, folder: cwd, env }, note) {
      const place = folderOf(id);
      const found = await find(program);
      if (found === null) throw new PortError('unavailable', `${program} is not installed on this machine, or is not on the PATH.`);
      if (!isAbsolute(cwd) || !(await stat(cwd).then((info) => info.isDirectory(), () => false))) throw new PortError('invalid', 'That folder is not on this machine. Give its whole path.');
      // Old runs go as new ones come. Their sessions are the harness's, and stay.
      for (const old of (await all().catch(fail)).filter((run) => !run.running).slice(KEPT_RUNS)) await rm(folderOf(old.id), { recursive: true, force: true });

      await mkdir(folder, { recursive: true, mode: 0o700 }).catch(fail);
      await mkdir(place, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'EEXIST') throw new PortError('invalid', 'There is a run with this ID already.');
        fail(error);
      });
      await writeFile(join(place, 'in'), input, { mode: 0o600 }).catch(fail);
      const [reading, writing] = await Promise.all([open(join(place, 'in'), 'r'), open(join(place, 'out'), 'a', 0o600)]);
      try {
        // Detached, it leads a group of its own, so that it outlives the app and is stopped with all it started.
        const [file, given] = await keeping(join(place, 'exit'), found, args);
        const child = spawn(file, given, { cwd, env: { ...(await environment()), ...env }, detached: true, stdio: [reading.fd, writing.fd, writing.fd], windowsHide: true, shell: WINDOWS && found.endsWith('.cmd') });
        // Nothing keeps it there but this process. Should it end first, the run is still seen to have ended, without how.
        if (WINDOWS) child.once('exit', (code) => void writeFile(join(place, 'exit'), code === null ? '' : String(code), { mode: 0o600 }).catch(() => undefined));
        await new Promise<void>((resolve, reject) => {
          child.once('spawn', resolve);
          child.once('error', (error) => reject(new PortError('unavailable', `${program} could not be started.`, { cause: error })));
        });
        child.unref();
        const pid = child.pid ?? 0;
        const startedAt = Date.now();
        const run: Kept = { note, startedAt, pid, born: (await alive([pid])).get(pid) ?? null };
        await writeFile(join(place, 'run.json'), JSON.stringify(run), { mode: 0o600 });
        const [now] = await runs([id]);
        return { id, note, startedAt, running: now?.running ?? false, exitCode: now?.exitCode ?? null };
      } catch (error) {
        await rm(place, { recursive: true, force: true });
        return fail(error);
      } finally {
        await Promise.all([reading.close(), writing.close()]);
      }
    },

    list: async () => (await all().catch(fail)).map(({ pid: _pid, ...run }) => run),

    async output(id) {
      const path = join(folderOf(id), 'out');
      try {
        const file = await open(path).catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
        if (file === null) return '';
        try {
          const { size } = await file.stat();
          const part = async (from: number, length: number): Promise<string> => {
            const buffer = Buffer.alloc(length);
            const { bytesRead } = await file.read(buffer, 0, length, from);
            return buffer.toString('utf8', 0, bytesRead);
          };
          return size <= HEAD_BYTES + TAIL_BYTES ? await part(0, size) : `${await part(0, HEAD_BYTES)}\n[…]\n${await part(size - TAIL_BYTES, TAIL_BYTES)}`;
        } finally {
          await file.close();
        }
      } catch (error) {
        return fail(error);
      }
    },

    async stop(id) {
      const running = async (): Promise<number | null> => {
        const [run] = await runs([id]).catch(fail);
        return run?.running === true ? run.pid : null;
      };
      const pid = await running();
      if (pid === null) return;
      if (WINDOWS) {
        await execute('taskkill', ['/PID', String(pid), '/T', '/F']).catch(() => undefined);
        return;
      }
      const signal = (name: 'SIGTERM' | 'SIGKILL'): void => {
        try {
          process.kill(-pid, name);
        } catch {
          // It ended by itself just before.
        }
      };
      signal('SIGTERM');
      for (const until = Date.now() + GRACE_MS; Date.now() < until; await sleep(50)) if ((await running()) === null) return;
      signal('SIGKILL');
      for (const until = Date.now() + GRACE_MS; Date.now() < until; await sleep(50)) if ((await running()) === null) return;
      throw new PortError('unknown', 'The agent could not be stopped.');
    },
  };
}
