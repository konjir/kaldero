import type { AnyEntityDefinition } from '@konjir/sync';
import { setupItemDefinition } from '../features/setup-item/setup-item.ts';

/**
 * Every entity the app has. The sync engine learns about an entity only from here.
 * The `feature` generator adds to this list.
 */
export const definitions: readonly AnyEntityDefinition[] = [
  setupItemDefinition,
];
