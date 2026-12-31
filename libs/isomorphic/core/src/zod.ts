import { z } from 'zod';

// Zod can write a faster parser as text and evaluate it, and tries that once to see whether it
// may. A page whose Content Security Policy forbids evaluating text reports even the attempt,
// so zod is told not to try, before any schema is made. Every schema gets `z` from here for
// that reason.
z.config({ jitless: true });

export { z };
