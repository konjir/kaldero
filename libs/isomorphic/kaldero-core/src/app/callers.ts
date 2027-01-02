import { deviceOwner, type Access, type Caller } from '@konjir/core';

/** An agent the person whose device this is has let use the app. It sees what they see, and may do less. */
export const ownersAgent: Caller = { id: deviceOwner.id, claims: { agent: true } };

/**
 * Only the person, never an agent acting for them. For what would let an agent give itself more
 * than it was given: running another with no limits, or changing what every harness runs.
 */
export const personOnly: Access = (caller) => caller.id !== null && caller.claims['agent'] !== true;
