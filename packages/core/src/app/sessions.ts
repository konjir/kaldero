import type { EntityDefinition, Space } from '@starter/sync';
import type { Repository } from '../repository.ts';

/** One space, open on this device: its storage, as the use cases need it. */
export interface SpaceSession {
  /** What the sync engine's operations take. */
  readonly space: Space;
  /** False when a newer version of the app wrote this space's database. It can be read, not changed. */
  readonly writable: boolean;
  repository<T>(definition: EntityDefinition<T>): Repository<T>;
}

/**
 * The spaces on this device. To begin with there is one personal space, and it is current. Importing a file
 * from another space opens that space and makes it current.
 */
export interface SpaceSessions {
  current(): SpaceSession;
  /** Opens a space's storage, creating it if needed, without making it current. */
  open(spaceId: string): Promise<SpaceSession>;
  /** Makes an open space the current one, and lets go of the one before. */
  makeCurrent(session: SpaceSession): Promise<void>;
  /** Lets go of a space that isn't current. If it never held any data, its storage is removed. */
  discard(session: SpaceSession): Promise<void>;
}
