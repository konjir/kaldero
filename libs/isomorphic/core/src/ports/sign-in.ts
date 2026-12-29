import type { Caller } from '../module.ts';

/**
 * Finds out who is calling a server, from the token they sent with the call. A server's host
 * asks this once for each call, and gives the caller to the method's `access` rule and to the
 * method. On a person's own device there is nobody to ask: every call is made as `deviceOwner`.
 *
 * Behavior every adapter must have:
 * - No token gives `nobody`.
 * - A token it does not accept gives `nobody` too, whatever is wrong with it: not a token at
 *   all, changed, out of date, or issued by or for someone else. It never throws for a token.
 * - A token it accepts gives a caller with an `id`, and the same `id` for the same person each time.
 * - When it can't tell right now, because what it checks against can't be reached, it fails
 *   with a `PortError` (`unavailable`). It never lets a caller in unchecked.
 */
export interface SignIn {
  callerOf(token: string | null): Promise<Caller>;
}
