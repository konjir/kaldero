import { PortError } from '@konjir/core';
import type { MachineNotes } from '@konjir/kaldero-core';
import { join } from 'node:path';
import { fileError, readText, replaceText } from './files.ts';

const fail = (error: unknown): never => {
  throw fileError(error, 'Kaldero’s own notes');
};

/** Notes as files in a folder of this machine's. */
export function fileNotes(folder: string): MachineNotes {
  const fileOf = (name: string): string => {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) throw new PortError('invalid', 'A note’s name is lower-case words joined by hyphens.');
    return join(folder, `${name}.txt`);
  };
  return {
    read: async (name) => readText(fileOf(name)).catch(fail),
    async write(name, text) {
      const path = fileOf(name);
      await replaceText(path, await readText(path), text).catch(fail);
    },
  };
}
