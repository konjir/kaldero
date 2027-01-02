import { PortError } from '@konjir/core';
import { createReadStream } from 'node:fs';
import { chmod, mkdir, open, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { createZstdDecompress } from 'node:zlib';

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code ?? undefined;
const missing = (error: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes(codeOf(error) ?? '');

/** A failure to read or write, as a `PortError`. `what` is for a person: "Codex’s settings". */
export function fileError(error: unknown, what: string): PortError {
  if (error instanceof PortError) return error;
  const code = codeOf(error);
  return new PortError(['EACCES', 'EPERM', 'EBUSY', 'ENOSPC', 'EROFS', 'EMFILE'].includes(code ?? '') ? 'unavailable' : 'unknown', `${what} could not be read or written${code === undefined ? '' : ` (${code})`}.`, { cause: error });
}

/** The file's text, or null when there is none. */
export async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

/** The names in a folder, or none when it isn't there. */
export async function namesIn(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder)).toSorted();
  } catch (error) {
    if (missing(error)) return [];
    throw error;
  }
}

/** When each of these was last written to, the newest first. Those that are gone are left out. */
export async function newestFirst(paths: readonly string[]): Promise<{ path: string; updatedAt: number; bytes: number }[]> {
  const found = await Promise.all(paths.map((path) => stat(path).then((info) => (info.isFile() ? { path, updatedAt: Math.round(info.mtimeMs), bytes: info.size } : null), () => null)));
  return found.filter((each) => each !== null).toSorted((a, b) => b.updatedAt - a.updatedAt);
}

/** Where a file really is. Settings are often links into a folder a person keeps in git, and a link must stay one. */
async function target(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (missing(error)) return path;
    throw error;
  }
}

let counter = 0;

/**
 * Replaces a file's text, so that whoever reads it sees all of the old or all of the new.
 * `before` is the text the new one was made from: when the file no longer says that, somebody
 * else wrote to it meanwhile, and nothing is changed.
 */
export async function replaceText(path: string, before: string | null, text: string): Promise<void> {
  const real = await target(path);
  await mkdir(dirname(real), { recursive: true });
  counter += 1;
  const temporary = `${real}.${process.pid}-${counter}.tmp`;
  const mode = await stat(real).then((info) => info.mode & 0o777, () => 0o600);
  try {
    await writeFile(temporary, text, { flag: 'wx', mode });
    await chmod(temporary, mode);
    if ((await readText(real)) !== before) throw new PortError('unavailable', 'The settings were changed by another program just now. Try again.');
    await rename(temporary, real);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** The objects of a file that has one JSON value a line, `.zst` or not. A line that isn't an object is passed over: the last one may be half written. */
export async function* jsonLines(path: string, { most = Number.POSITIVE_INFINITY }: { readonly most?: number } = {}): AsyncGenerator<Record<string, unknown>> {
  const file = createReadStream(path);
  const input = path.endsWith('.zst') ? file.pipe(createZstdDecompress()) : file;
  let failure: unknown;
  // `readline` doesn't pass on a stream's failure, so it is kept and thrown at the end.
  const fail = (error: unknown): void => {
    failure = error;
    lines.close();
  };
  const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
  file.on('error', fail);
  input.on('error', fail);
  let read = 0;
  try {
    for await (const line of lines) {
      read += line.length;
      const value = parseObject(line);
      if (value !== null) yield value;
      if (read > most) return;
    }
    if (failure !== undefined) throw failure;
  } finally {
    lines.close();
    file.destroy();
  }
}

/** The last of a file, as text, from the start of a line. */
export async function lastLines(path: string, bytes: number): Promise<string[]> {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const from = Math.max(0, size - bytes);
    const buffer = Buffer.alloc(size - from);
    await file.read(buffer, 0, buffer.length, from);
    const lines = buffer.toString('utf8').split('\n');
    return from === 0 ? lines : lines.slice(1);
  } finally {
    await file.close();
  }
}

/** The text as an object, or null when it isn't one. */
export function parseObject(text: string): Record<string, unknown> | null {
  try {
    return asObject(JSON.parse(text));
  } catch {
    return null;
  }
}

export const asObject = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
export const asText = (value: unknown): string | null => (typeof value === 'string' ? value : null);
export const asList = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** Every file under a folder, as paths from it with "/" between their parts. Stops at `most`. */
export async function filesUnder(folder: string, most: number, prefix = ''): Promise<string[]> {
  const found: string[] = [];
  for (const name of await namesIn(join(folder, prefix))) {
    if (found.length > most) break;
    const path = `${prefix}${name}`;
    const info = await stat(join(folder, path));
    if (info.isDirectory()) found.push(...(await filesUnder(folder, most - found.length, `${path}/`)));
    else if (info.isFile()) found.push(path);
  }
  return found;
}
