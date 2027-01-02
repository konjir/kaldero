import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export type Environment = Readonly<Record<string, string | undefined>>;

const run = promisify(execFile);
const MARK = '__kaldero_environment__';
/** What one agent's program tells the programs it starts. Another agent must not take itself for its child. */
const INHERITED = /^(CLAUDECODE|CLAUDE_CODE_(ENTRYPOINT|SESSION_ID|SSE_PORT|CHILD_SESSION|EXECPATH)|CODEX_(THREAD_ID|SANDBOX.*)|ELECTRON_RUN_AS_NODE|VSCODE_.*)$/;

const withoutInherited = (env: Environment): Environment => Object.fromEntries(Object.entries(env).filter(([name]) => !INHERITED.test(name)));

/**
 * The variables a person's own terminal has. An app opened from the Dock or a menu is given few
 * of them: not the folders where harnesses are installed, nor the keys they need. So there the
 * person's shell is asked once. In a terminal they are here already.
 */
export async function personsEnvironment(env: Environment = process.env): Promise<Environment> {
  const shell = env['SHELL'];
  if (env['SHLVL'] !== undefined || shell === undefined || process.platform === 'win32') return withoutInherited(env);
  try {
    // A start-up file may print things of its own, so what is wanted comes after a mark.
    const { stdout } = await run(shell, ['-ilc', `printf '%s\\0' ${MARK}; env -0`], { timeout: 10_000, maxBuffer: 10_000_000, env: { ...env, TERM: 'dumb' } });
    const found = stdout.slice(stdout.indexOf(`${MARK}\0`) + MARK.length + 1).split('\0');
    const theirs = Object.fromEntries(found.filter((line) => line.includes('=')).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
    return withoutInherited({ ...env, ...theirs });
  } catch {
    return withoutInherited(env);
  }
}
