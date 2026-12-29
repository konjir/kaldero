// A command line for any app. It has no commands of its own: every method of the modules it is
// given is one, with a flag for each field of the method's input. So a new feature can be used
// from a terminal the moment it exists, by a person or by an agent checking its own work.
import type { NamedMethod, Reply } from '@konjir/client-api';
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
  /** The methods to make commands of: `methodsOf(modules)`. */
  readonly methods: readonly NamedMethod[];
  /** Carries a call to the app and brings back the reply. The handler `compose` makes is what checks the input. */
  call(method: string, input: unknown): Promise<Reply>;
  /** What was typed after the name. */
  readonly argv: readonly string[];
  readonly stdout: Output;
  readonly stderr: Output;
}

/** How a run ended, as a process exit code. */
export const EXIT = { ok: 0, failed: 1, usage: 2 } as const;

/** `exportData` is typed as `export-data`. */
const typed = (name: string): string => name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** `storage.exportData` is typed as `storage export-data`. */
const commandOf = (method: NamedMethod): string => method.name.split('.').map(typed).join(' ');

interface Field {
  readonly name: string;
  readonly flag: string;
  readonly required: boolean;
  /** Text is taken as it is typed. Anything else is read as JSON, or from a file. */
  readonly text: boolean;
  readonly hint: string;
}

const HINTS: Readonly<Record<string, string>> = { string: 'text', number: 'number', integer: 'number', boolean: 'true|false' };

/** The fields of a method's input, read from its schema. */
function fieldsOf(method: NamedMethod): Field[] {
  const { properties = {}, required = [] } = method.input.toJSONSchema({ io: 'input', unrepresentable: 'any' }) as { properties?: Record<string, { type?: unknown }>; required?: string[] };
  return Object.entries(properties).map(([name, { type }]) => ({ name, flag: typed(name), required: required.includes(name), text: type === 'string', hint: (typeof type === 'string' ? HINTS[type] : undefined) ?? 'json|@file' }));
}

function help({ name, description, methods }: CliOptions): string {
  const commands = methods.flatMap((method) => {
    const flags = fieldsOf(method).map((field) => (field.required ? `--${field.flag} <${field.hint}>` : `[--${field.flag} <${field.hint}>]`));
    return [`  ${[name, commandOf(method), ...flags].join(' ')}`, `      ${method.description}`];
  });
  return [
    description,
    '',
    `Usage: ${name} <module> <command> [--<field> <value> …] [--out <file>]`,
    '',
    'Commands:',
    ...commands,
    '',
    'A text field takes what is typed. Any other field takes JSON, or @<file> for the bytes of a file.',
    'A command that gives bytes writes them to --out <file>, or to standard output when that is not a terminal.',
    '',
  ].join('\n');
}

class UsageError extends Error {}

async function valueOf(field: Field, typedValue: string): Promise<unknown> {
  if (field.text) return typedValue;
  if (typedValue.startsWith('@')) {
    try {
      return new Uint8Array(await readFile(typedValue.slice(1)));
    } catch {
      throw new UsageError(`The file ${typedValue.slice(1)} can’t be read.`);
    }
  }
  try {
    return JSON.parse(typedValue) as unknown;
  } catch {
    // The app says what is wrong with it, as it does for any input.
    return typedValue;
  }
}

/** What was typed after the command: a value for each field given, and where to write. A field called `out` takes the place of `--out`. */
async function parse(fields: readonly Field[], argv: readonly string[]): Promise<{ input: Record<string, unknown>; out: string | undefined }> {
  const own = { out: { type: 'string', short: 'o' } } as const;
  let values: Record<string, string | boolean | undefined>;
  try {
    ({ values } = parseArgs({ args: [...argv], allowPositionals: false, options: { ...own, ...Object.fromEntries(fields.map((field) => [field.flag, { type: 'string' } as const])) } }));
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'The arguments are not valid.');
  }
  const input: Record<string, unknown> = {};
  for (const field of fields) {
    const typedValue = values[field.flag];
    if (typeof typedValue === 'string') input[field.name] = await valueOf(field, typedValue);
  }
  const out = fields.some((field) => field.flag === 'out') ? undefined : values['out'];
  return { input, out: typeof out === 'string' ? out : undefined };
}

/** Runs one command and resolves with the exit code. It never throws for what a person typed. */
export async function runCli(options: CliOptions): Promise<number> {
  const { name, methods, stdout, stderr } = options;
  try {
    const [module, command, ...rest] = options.argv;
    if (module === undefined || module === 'help' || options.argv.some((each) => each === '--help' || each === '-h')) {
      stdout.write(help(options));
      return EXIT.ok;
    }
    const method = methods.find((candidate) => commandOf(candidate) === `${module} ${command}`);
    if (method === undefined) throw new UsageError(`There is no command "${[module, command].filter((part) => part !== undefined).join(' ')}". Run "${name} help" for the list.`);

    const { input, out } = await parse(fieldsOf(method), rest);
    const reply = await options.call(method.name, input);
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
