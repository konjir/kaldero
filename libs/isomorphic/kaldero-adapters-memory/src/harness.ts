import type { Harness, HarnessId, Session, SetupEntry, SetupItem } from '@konjir/kaldero-core';

export interface MemoryHarness extends Harness {
  /** Adds a session, as someone using the harness in a terminal would. */
  add(session: Session): void;
  /** Puts something in its settings, as someone editing them by hand would. */
  put(entry: SetupEntry): void;
}

/** A harness with nothing behind it. `cannot` says what it refuses, which is nothing when left out. */
export function memoryHarness(id: HarnessId, { cannot = () => null }: { readonly cannot?: (item: SetupItem) => string | null } = {}): MemoryHarness {
  const sessions = new Map<string, Session>();
  const entries = new Map<string, SetupEntry>();
  const put = (entry: SetupEntry): void => void entries.set(`${entry.kind}/${entry.name}`, entry);
  return {
    id,
    name: `Memory ${id}`,
    program: `memory-${id}`,
    sessions: (limit) =>
      Promise.resolve(
        [...sessions.values()]
          .toSorted((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, limit)
          .map(({ id: sessionId, title, folder, updatedAt }) => ({ id: sessionId, title, folder, updatedAt })),
      ),
    session: (sessionId) => Promise.resolve(sessions.get(sessionId) ?? null),
    launch: ({ sessionId, newId, folder, prompt, permission, model }) => ({ program: `memory-${id}`, args: [permission, sessionId ?? newId, ...(model === undefined ? [] : [model]), sessionId === null ? 'new' : 'again'], input: prompt, folder, env: {}, sessionId }),
    openCommand: ({ id: sessionId }) => [`memory-${id}`, sessionId],
    sessionIdIn: (output) => /session=(\S+)/.exec(output)?.[1] ?? null,
    setup: () => Promise.resolve([...entries.values()]),
    cannot,
    write: (item) => Promise.resolve(put({ kind: item.kind, name: item.name, item, only: [] })),
    remove: async (kind, name) => void entries.delete(`${kind}/${name}`),
    add: (session) => void sessions.set(session.id, session),
    put,
  };
}
