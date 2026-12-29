// Sign-in by JSON Web Token, as most identity providers issue them. It needs only web-standard
// APIs (Web Crypto, fetch), so the same code serves Node, Bun and an edge runtime.
import { nobody, PortError, type SignIn } from '@konjir/core';
import { createLocalJWKSet, createRemoteJWKSet, jwtVerify, type JSONWebKeySet } from 'jose';

export interface JwtSignInOptions {
  /** Who issues the tokens. Every token must name it as `iss`. */
  readonly issuer: string;
  /** Who the tokens are issued for: this server. Every token must name it as `aud`. */
  readonly audience: string;
  /** The issuer's public keys: the address it publishes them at (its JWKS URL), or the keys themselves. */
  readonly keys: string | JSONWebKeySet;
}

/** What is wrong with a token, by jose's code for it. Anything else that fails is not the token's doing. */
const REFUSED = new Set(['ERR_JWT_INVALID', 'ERR_JWS_INVALID', 'ERR_JWT_EXPIRED', 'ERR_JWT_CLAIM_VALIDATION_FAILED', 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED', 'ERR_JOSE_ALG_NOT_ALLOWED', 'ERR_JOSE_NOT_SUPPORTED', 'ERR_JWKS_NO_MATCHING_KEY', 'ERR_JWKS_MULTIPLE_MATCHING_KEYS']);

/**
 * Takes a caller for who their token says they are, once the token is found to be signed by
 * the issuer, meant for this server and not out of date. The caller's `id` is the token's
 * `sub`, and its `claims` are everything else the token says.
 */
export function jwtSignIn({ issuer, audience, keys }: JwtSignInOptions): SignIn {
  // Fetched when first needed, kept, and fetched again when a token names a key that is not among them.
  const keySet = typeof keys === 'string' ? createRemoteJWKSet(new URL(keys)) : createLocalJWKSet(keys);
  return {
    async callerOf(token) {
      if (token === null) return nobody;
      try {
        const { payload } = await jwtVerify(token, keySet, { issuer, audience });
        // A token that names nobody lets nobody in.
        if (typeof payload.sub !== 'string' || payload.sub === '') return nobody;
        return { id: payload.sub, claims: payload };
      } catch (error) {
        if (REFUSED.has((error as { code?: unknown } | null)?.code as string)) return nobody;
        throw new PortError('unavailable', 'Sign-in can’t be checked right now.', { cause: error });
      }
    },
  };
}
