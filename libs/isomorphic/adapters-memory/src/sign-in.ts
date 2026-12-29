import { nobody, type Caller, type SignIn } from '@konjir/core';

export interface MemorySignIn extends SignIn {
  /** Signs someone in, and gives the token that says so. */
  tokenFor(id: string, claims?: Readonly<Record<string, unknown>>): string;
}

/** Sign-in that is a Map of the tokens it has given out. A test signs in whoever it needs. */
export function memorySignIn(): MemorySignIn {
  const callers = new Map<string, Caller>();
  return {
    tokenFor(id, claims = {}) {
      const token = `token-${crypto.randomUUID()}`;
      callers.set(token, { id, claims });
      return token;
    },
    callerOf: (token) => Promise.resolve((token === null ? undefined : callers.get(token)) ?? nobody),
  };
}
