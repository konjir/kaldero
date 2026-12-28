// A command line for any app. It has no commands of its own: every method of the app's client
// API is one, so a new feature can be used from a terminal the moment it exists.
import type { Reply } from '@starter/client-api';
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

/** Where the command line writes. `process.stdout` and `process.stderr` are two. */
export interface Output {
  write(data: string | Uint8Array): unknown;
  /** True when a person is reading it, and not a file or another program. */
  readonly isTTY?: boolean;
}

export interface CliOptions {
  /** What people type to run it. */
  readonly name: string;
  /** One line that says what the app is. */
  readonly description: string;
  /** The app's method schemas, from its client API. Only their names are read here. */
  readonly methods: Readonly<Record<string, unknown>>;
  /** Carries a call to the API and brings back the reply. The handler `createHandler` makes is one, and it checks the arguments. */
  call(method: string, args: unknown[]): Promise<Reply>;
  /** What was typed after the name. */
  readonly argv: readonly string[];
  readonly stdout: Output;
  readonly stderr: Output;
}

/** How a run ended, as a process exit code. */
export const EXIT = { ok: 0, failed: 1, usage: 2 } as const;

/** `exportData` is typed as `export-data`. */
const typed = (name: string): string => name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

function help({ name, description, methods }: CliOptions): string {
  const commands = Object.keys(methods).map((method) => `  ${name} ${method.split('.').map(typed).join(' ')}`);
  return [
    description,
    '',
    `Usage: ${name} <group> <command> [arguments] [--out <file>]`,
    '',
    'Commands:',
    ...commands,
    '',
    'An argument is JSON, or plain text where it is not JSON, or @<file> for the bytes of a file.',
    'A command that gives bytes writes them to --out <file>, or to standard output when that is not a terminal.',
    '',
  ].join('\n');
}

class UsageError extends Error {}

async function argument(text: string): Promise<unknown> {
  if (text.startsWith('@')) {
    try {
      return new Uint8Array(await readFile(text.slice(1)));
    } catch {
      throw new UsageError(`The file ${text.slice(1)} can’t be read.`);
    }
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function parse(argv: readonly string[]): { positionals: string[]; out: string | undefined; help: boolean } {
  try {
    const { positionals, values } = parseArgs({ args: [...argv], allowPositionals: true, options: { out: { type: 'string', short: 'o' }, help: { type: 'boolean', short: 'h' } } });
    return { positionals, out: values.out, help: values.help ?? false };
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'The arguments are not valid.');
  }
}

/** Runs one command and resolves with the exit code. It never throws for what a person typed. */
export async function runCli(options: CliOptions): Promise<number> {
  const { name, methods, stdout, stderr } = options;
  try {
    const { positionals, out, help: asked } = parse(options.argv);
    const [group, command, ...rest] = positionals;
    if (asked || group === undefined || group === 'help') {
      stdout.write(help(options));
      return EXIT.ok;
    }
    const method = Object.keys(methods).find((candidate) => candidate.split('.').map(typed).join(' ') === `${group} ${command}`);
    if (method === undefined) throw new UsageError(`There is no command "${[group, command].filter((part) => part !== undefined).join(' ')}". Run "${name} help" for the list.`);

    const reply = await options.call(method, await Promise.all(rest.map(argument)));
    if (!reply.ok) {
      stderr.write(`${reply.error.message}\n`);
      return EXIT.failed;
    }
    const { value } = reply;
    const bytes = value instanceof Uint8Array;
    if (bytes && out === undefined && stdout.isTTY === true) throw new UsageError('This command gives bytes. Add --out <file>, or send the output to a file or a program.');
    const result = bytes ? value : value === undefined ? '' : `${JSON.stringify(value, null, 2)}\n`;
    if (out === undefined) stdout.write(result);
    else await writeFile(out, result);
    return EXIT.ok;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    stderr.write(`${error.message}\n`);
    return EXIT.usage;
  }
}
