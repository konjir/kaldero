import type { Cursor, Listed } from '@starter/sync';
import { PortError } from './errors.ts';

/**
 * A place outside the device that holds files: a folder, or a cloud provider. It needs only
 * the four operations every provider has, so that a new provider is a small adapter.
 *
 * Paths are relative, use `/` between segments, and each segment is letters, digits, `.`, `_`
 * or `-`. That set is safe on every file system and provider.
 *
 * Behavior every adapter must have:
 * - `createIfAbsent` never overwrites, and tells the caller which happened.
 * - `get` returns null for a missing file. An empty file is a valid file.
 * - `list` yields the paths under a prefix in ascending order, and resumes from a cursor.
 * - `delete` of a missing file does nothing.
 * - A path outside the rules above is refused with a `PortError` (`invalid`).
 */
export interface RemoteStore {
  list(prefix: string, after?: Cursor): AsyncIterable<Listed<string>>;
  get(path: string): Promise<Uint8Array | null>;
  createIfAbsent(path: string, bytes: Uint8Array): Promise<'created' | 'exists'>;
  delete(path: string): Promise<void>;
}

const SEGMENT = /^[A-Za-z0-9._-]+$/;

function isValidSegment(segment: string): boolean {
  return SEGMENT.test(segment) && segment !== '.' && segment !== '..';
}

/** For adapters: refuses a path that isn't safe everywhere. */
export function assertRemotePath(path: string): void {
  if (!path.split('/').every(isValidSegment)) throw new PortError('invalid', 'A remote path is segments of letters, digits, ".", "_" or "-", joined by "/".');
}

/** For adapters: a list prefix is empty, or a valid path with an optional trailing "/". */
export function assertRemotePrefix(prefix: string): void {
  if (prefix !== '') assertRemotePath(prefix.endsWith('/') ? prefix.slice(0, -1) : prefix);
}
