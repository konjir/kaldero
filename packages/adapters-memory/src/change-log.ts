import type { ChangeLog } from '@starter/core';
import type { Change } from '@starter/sync';

/** A change log in an array. The cursor is the number of changes read so far. */
export function memoryChangeLog(): ChangeLog {
  const changes: Change[] = [];
  const ids = new Set<string>();
  return {
    async append(added) {
      for (const change of added) {
        if (ids.has(change.id)) continue;
        ids.add(change.id);
        changes.push(structuredClone(change));
      }
    },
    async has(id) {
      return ids.has(id);
    },
    async *read(after) {
      for (let index = after === undefined ? 0 : Number(after); index < changes.length; index += 1) {
        yield { change: structuredClone(changes[index]!), cursor: String(index + 1) };
      }
    },
  };
}
