import { nobody, type SignIn } from '@konjir/core';
import { expectPortError, type Factory, type TestApi } from './test-api.ts';

export interface SignInWorld {
  readonly signIn: SignIn;
  /** A token the adapter accepts for this person, vouching for these claims. */
  tokenFor(id: string, claims?: Readonly<Record<string, unknown>>): Promise<string>;
  /** Tokens it must not accept, for reasons of the adapter's own: out of date, or issued by or for someone else. */
  readonly refused: readonly string[];
  /** The same adapter where what it checks against can't be reached, if that can happen to it. */
  readonly unreachable?: SignIn;
}

export function signInContract(make: Factory<SignInWorld>, { describe, it, expect }: TestApi): void {
  describe('SignIn contract', () => {
    it('takes a call with no token for nobody’s', async () => {
      const { signIn } = await make();
      expect(await signIn.callerOf(null)).toEqual(nobody);
    });

    it('takes a token it accepts for the person it was issued to, the same each time', async () => {
      const { signIn, tokenFor } = await make();
      const [ada, grace] = [await tokenFor('ada', { role: 'admin' }), await tokenFor('grace')];
      const first = await signIn.callerOf(ada);
      expect(first.id).toBe('ada');
      expect(first.claims['role']).toBe('admin');
      expect((await signIn.callerOf(ada)).id).toBe('ada');
      const other = await signIn.callerOf(grace);
      expect(other.id).toBe('grace');
      expect(other.claims['role']).toBe(undefined);
    });

    it('takes a token it does not accept for nobody’s, and never throws for one', async () => {
      const { signIn, tokenFor, refused } = await make();
      const good = await tokenFor('ada');
      // One character of a good token changed: at its start, in its middle and near its end.
      // Not the very last, whose low bits a token in base64 does not use.
      const changed = [0, Math.floor(good.length / 2), good.length - 2].map((at) => `${good.slice(0, at)}${good[at] === 'A' ? 'B' : 'A'}${good.slice(at + 1)}`);
      for (const token of ['', ' ', 'x', 'a.b.c', 'null', `Bearer ${good}`, `${good}x`, good.slice(0, -4), ...changed, ...refused]) expect(await signIn.callerOf(token)).toEqual(nobody);
      expect((await signIn.callerOf(good)).id).toBe('ada');
    });

    it('fails as unavailable when it can’t check, and lets nobody in unchecked', async () => {
      const { unreachable, tokenFor } = await make();
      if (unreachable === undefined) return;
      const token = await tokenFor('ada');
      await expectPortError(expect, () => unreachable.callerOf(token), 'unavailable');
      // With no token there is nothing to check.
      expect(await unreachable.callerOf(null)).toEqual(nobody);
    });
  });
}
