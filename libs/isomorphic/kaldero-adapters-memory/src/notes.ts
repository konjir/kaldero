import { PortError } from '@konjir/core';
import type { MachineNotes } from '@konjir/kaldero-core';

const check = (name: string): void => {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) throw new PortError('invalid', 'A note’s name is lower-case words joined by hyphens.');
};

export function memoryNotes(): MachineNotes {
  const notes = new Map<string, string>();
  return {
    async read(name) {
      check(name);
      return notes.get(name) ?? null;
    },
    async write(name, text) {
      check(name);
      notes.set(name, text);
    },
  };
}
