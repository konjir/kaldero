import { z } from '@konjir/core';

/**
 * What the server is told as it starts, each from the environment variable of the same name.
 * `readConfig` in `main.ts` checks them, and the server does not start without them.
 */
export const configSchema = z.object({
  /** The port to listen on. 0 takes any that is free. */
  PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
  /** The address to listen at. Every address of the machine when left out, as a container needs. */
  HOST: z.string().min(1).default('0.0.0.0'),
  /** The folder the server keeps its data in. It is made when it is not there. */
  DATA_FOLDER: z.string().min(1),
  /** The largest request taken, in bytes. A file a device syncs must fit in one, as base64. */
  MAX_REQUEST_BYTES: z.coerce.number().int().min(1024).default(16_777_216),
  /** Who issues the tokens callers sign in with: the identity provider's issuer URL. */
  AUTH_ISSUER: z.url(),
  /** Who the tokens must be issued for: this server, as the identity provider names it. */
  AUTH_AUDIENCE: z.string().min(1),
  /** Where the issuer publishes its public keys: its JWKS URL. */
  AUTH_KEYS: z.url(),
  /** The origins of the web pages that may call from a browser, with commas between them. */
  ALLOWED_ORIGINS: z
    .string()
    .default('')
    .transform((text) => text.split(',').map((origin) => origin.trim()).filter((origin) => origin !== '')),
});

export type Config = z.infer<typeof configSchema>;
