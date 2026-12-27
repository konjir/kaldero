import type { Change } from './change.ts';

/** Turns the fields of a change written in schema version N into the fields of version N + 1. Pure: no I/O, no clock. */
export type Upcaster = (fields: Readonly<Record<string, unknown>>) => Record<string, unknown>;

/** Upcasters by the version they read: `{ 1: v1ToV2, 2: v2ToV3 }`. */
export type Upcasters = Readonly<Record<number, Upcaster>>;

export interface Versioned {
  readonly name: string;
  readonly schemaVersion: number;
  readonly upcasters: Upcasters;
}

/** The versions that have no upcaster. An entity at version 3 needs upcasters for 1 and 2. */
export function missingUpcasters({ schemaVersion, upcasters }: Versioned): number[] {
  const missing: number[] = [];
  for (let version = 1; version < schemaVersion; version += 1) if (upcasters[version] === undefined) missing.push(version);
  return missing;
}

/** Throws when a schema version was bumped without its upcaster. Run it in a test, so that the bump fails the checks. */
export function assertUpcasters(definition: Versioned): void {
  const missing = missingUpcasters(definition);
  if (missing.length > 0) {
    throw new Error(`"${definition.name}" is at schema version ${definition.schemaVersion} but has no upcaster from version ${missing.join(', ')}. Every bump needs one, or older changes can't be read.`);
  }
}

/**
 * Brings a change forward to the definition's schema version.
 * Returns `undefined` when the change is newer than this app understands. The caller must keep
 * such a change and apply it after the app updates, never drop it.
 */
export function upcast(change: Change, definition: Versioned): Change | undefined {
  if (change.schemaVersion > definition.schemaVersion) return undefined;
  if (change.schemaVersion === definition.schemaVersion) return change;
  assertUpcasters(definition);
  let fields: Readonly<Record<string, unknown>> = change.fields;
  // A delete has no fields to bring forward; only its version moves.
  if (change.operation === 'put') for (let version = change.schemaVersion; version < definition.schemaVersion; version += 1) fields = upcasterFrom(definition, version)(fields);
  return { ...change, schemaVersion: definition.schemaVersion, fields };
}

function upcasterFrom(definition: Versioned, version: number): Upcaster {
  const upcaster = definition.upcasters[version];
  if (upcaster === undefined) throw new Error(`"${definition.name}" has no upcaster from version ${version}.`);
  return upcaster;
}
