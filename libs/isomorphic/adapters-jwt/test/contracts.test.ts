import { signInContract } from '@konjir/contracts';
import { describe, expect, it } from 'bun:test';
import { exportJWK, generateKeyPair, SignJWT, UnsecuredJWT, type CryptoKey } from 'jose';
import { jwtSignIn } from '../src/index.ts';

const ISSUER = 'https://issuer.example';
const AUDIENCE = 'https://api.example';
const NOW = Math.floor(Date.now() / 1000);

interface Issued {
  readonly issuer?: string;
  readonly audience?: string;
  readonly expires?: number;
  readonly subject?: string;
}

const tokenFrom = (key: CryptoKey, { issuer = ISSUER, audience = AUDIENCE, expires = NOW + 60, subject = 'ada' }: Issued = {}, claims: Readonly<Record<string, unknown>> = {}): Promise<string> =>
  new SignJWT({ ...claims }).setProtectedHeader({ alg: 'ES256', kid: 'one' }).setIssuer(issuer).setAudience(audience).setSubject(subject).setIssuedAt(NOW - 120).setExpirationTime(expires).sign(key);

signInContract(async () => {
  const [issuer, other] = [await generateKeyPair('ES256'), await generateKeyPair('ES256')];
  const keys = { keys: [{ ...(await exportJWK(issuer.publicKey)), kid: 'one', alg: 'ES256' }] };
  return {
    signIn: jwtSignIn({ issuer: ISSUER, audience: AUDIENCE, keys }),
    tokenFor: (id, claims) => tokenFrom(issuer.privateKey, { subject: id }, claims),
    refused: [
      await tokenFrom(issuer.privateKey, { expires: NOW - 60 }),
      await tokenFrom(issuer.privateKey, { issuer: 'https://someone-else.example' }),
      await tokenFrom(issuer.privateKey, { audience: 'https://another-api.example' }),
      await tokenFrom(issuer.privateKey, { subject: '' }),
      // Signed, but not by the issuer.
      await tokenFrom(other.privateKey),
      // Not signed at all.
      new UnsecuredJWT({}).setIssuer(ISSUER).setAudience(AUDIENCE).setSubject('ada').setExpirationTime(NOW + 60).encode(),
    ],
    // An address nothing answers at: the keys can't be fetched.
    unreachable: jwtSignIn({ issuer: ISSUER, audience: AUDIENCE, keys: 'http://127.0.0.1:9/keys.json' }),
  };
}, { describe, it, expect });

describe('jwtSignIn', () => {
  it('gives everything the token says as the caller’s claims', async () => {
    const { publicKey, privateKey } = await generateKeyPair('ES256');
    const signIn = jwtSignIn({ issuer: ISSUER, audience: AUDIENCE, keys: { keys: [{ ...(await exportJWK(publicKey)), kid: 'one', alg: 'ES256' }] } });
    const caller = await signIn.callerOf(await tokenFrom(privateKey, {}, { roles: ['admin'], email_verified: true }));
    expect(caller).toMatchObject({ id: 'ada', claims: { iss: ISSUER, aud: AUDIENCE, sub: 'ada', roles: ['admin'], email_verified: true } });
  });
});
