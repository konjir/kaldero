import { PortError } from '@starter/core';
import { link, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const code = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code ?? undefined;

/** Turns a file-system failure into a PortError. Paths are left out of the message: they can name user data. */
export function fileError(error: unknown): PortError {
  if (error instanceof PortError) return error;
  const unavailable = ['EACCES', 'EPERM', 'EBUSY', 'ENOSPC', 'EROFS', 'EMFILE'].includes(code(error) ?? '');
  return new PortError(unavailable ? 'unavailable' : 'unknown', `File system error${code(error) === undefined ? '' : ` (${code(error)})`}.`, { cause: error });
}

/** The file's bytes, or null when there is no such file. */
export async function readIfPresent(path: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(path));
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(code(error) ?? '')) return null;
    throw fileError(error);
  }
}

let counter = 0;

/**
 * Creates the file unless it exists, and never leaves a half-written one under its real name:
 * the bytes go to a temporary file, which is then hard-linked into place. Linking fails if the
 * name is taken, so two writers can't both win. `temporaryDirectory` must be on the same volume.
 */
export async function createIfAbsent(path: string, bytes: Uint8Array, temporaryDirectory: string): Promise<'created' | 'exists'> {
  counter += 1;
  const temporary = join(temporaryDirectory, `${process.pid}-${Date.now()}-${counter}`);
  try {
    await mkdir(temporaryDirectory, { recursive: true });
    await mkdir(dirname(path), { recursive: true });
    await writeFile(temporary, bytes, { flag: 'wx' });
    try {
      await link(temporary, path);
      return 'created';
    } catch (error) {
      if (code(error) === 'EEXIST') return 'exists';
      throw error;
    }
  } catch (error) {
    throw fileError(error);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function removeIfPresent(path: string): Promise<void> {
  try {
    await rm(path, { force: true });
  } catch (error) {
    // A folder in the file's place means the file isn't there.
    if (!['EISDIR', 'EPERM', 'ENOTDIR'].includes(code(error) ?? '')) throw fileError(error);
  }
}

/** Every file under the folder, as paths relative to it with "/" between segments. Skips names `keep` rejects. */
export async function listFiles(folder: string, keep: (name: string) => boolean): Promise<string[]> {
  const found: string[] = [];
  const walk = async (directory: string, prefix: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(code(error) ?? '')) return;
      throw fileError(error);
    }
    for (const entry of entries) {
      if (!keep(entry.name)) continue;
      if (entry.isDirectory()) await walk(join(directory, entry.name), `${prefix}${entry.name}/`);
      else if (entry.isFile()) found.push(`${prefix}${entry.name}`);
    }
  };
  await walk(folder, '');
  return found.toSorted();
}
