import { z } from '@konjir/core';
import { defineEntity } from '@konjir/sync';
import { harnessIds, type HarnessId } from '../../ports/harness.ts';

export const setupKinds = ['skill', 'mcp-server', 'agent'] as const;
export type SetupKind = (typeof setupKinds)[number];

/** What any item may be called. It may come from another device, so it can't name a place on this one. */
export const itemName = z.string().max(64).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, 'A name is letters, digits, hyphens and underscores.');
/** A skill's name is a folder's, and an agent's is a file's. Both are held to the open skill format's rule. */
const fileName = itemName.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'A name is lower-case letters and digits, in words joined by single hyphens.');

/** A path inside a skill's folder, with "/" between its parts, that can't lead out of it. */
const filePath = z
  .string()
  .max(400)
  .refine((path) => path !== 'SKILL.md' && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..') && !/[\\:\0]/.test(path), 'This is not a path inside the skill’s folder.');

const skillFile = z.strictObject({ text: z.string(), executable: z.boolean() });

const skill = z.strictObject({
  kind: z.literal('skill'),
  name: fileName,
  /** The whole SKILL.md, as its author wrote it, so that nothing in it is lost. */
  text: z.string().regex(/^---\r?\n(?:.*\r?\n)*?description:[\s\S]*?\r?\n---/, 'A SKILL.md begins with a header between two lines of “---”, and its “description” says when to use it.'),
  /** The other files in the skill's folder. Text only. */
  files: z.record(filePath, skillFile).default({}),
});

/** A variable's name in `${…}`. Its value is never kept here: it may be a secret, and this syncs. */
const REFERENCE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const SECRET_NAME = /token|secret|password|passwd|api[-_]?key|access[-_]?key|private[-_]?key|credential|authorization|cookie/i;
const SECRET_VALUE = /\b(sk|pk|rk|ghp|gho|ghs|ghu|github_pat|glpat|xox[abprs]|AKIA|ASIA|eyJ)[-_A-Za-z0-9]{12,}/;

/** True when a value looks like a secret written out. Being wrong the safe way costs a variable. */
function holdsSecret(name: string, value: string): boolean {
  const literal = value.replaceAll(REFERENCE, '').replace(/^(bearer|basic|token)\b/i, '').trim();
  return SECRET_VALUE.test(value) || (SECRET_NAME.test(name) && literal !== '');
}

/** Headers and variables. What looks like a secret is refused by name, and its value is not repeated. */
const values = z.record(z.string().regex(/^[A-Za-z0-9_-]+$/), z.string()).superRefine((all, context) => {
  for (const [name, value] of Object.entries(all)) {
    if (holdsSecret(name, value)) context.addIssue({ code: 'custom', message: `${name} looks like a secret. Keep it in an environment variable, and write \${NAME} here.` });
  }
});

/** A header's name is the same in any case, so the one that matters here is written one way. */
const headers = values.transform((all) => Object.fromEntries(Object.entries(all).map(([name, value]) => [name.toLowerCase() === 'authorization' ? 'Authorization' : name, value])));

/** The `mcpServers` form, as Claude Code and Copilot have it, and no more of it than every harness could have. */
const server = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('stdio'), command: z.string().min(1), args: z.array(z.string()).default([]), env: values.default({}) }),
  z.strictObject({ type: z.literal('http'), url: z.string().regex(/^(https?:\/\/|\$\{)/, 'An address begins with https:// or http://.'), headers: headers.default({}) }),
]);
export type McpServer = z.infer<typeof server>;

const mcpServer = z.strictObject({ kind: z.literal('mcp-server'), name: itemName, server }).superRefine(({ server: each }, context) => {
  const written = each.type === 'stdio' ? [each.command, ...each.args] : [each.url];
  if (written.some((value) => SECRET_VALUE.test(value))) context.addIssue({ code: 'custom', message: 'This holds what looks like a secret. Keep it in an environment variable, and write ${NAME} here.' });
});

const agent = z.strictObject({
  kind: z.literal('agent'),
  name: fileName,
  /** When to use it. Other agents choose it by this. */
  description: z.string().trim().min(1),
  instructions: z.string().trim().min(1),
});

/** One thing that is written once and every harness gets. */
export const setupItem = z.discriminatedUnion('kind', [skill, mcpServer, agent]);
export type SetupItem = z.infer<typeof setupItem>;

/** Something in a harness's settings. `item` is null when it can't be had as a `SetupItem`, and `why` says so for a person. */
export type SetupEntry =
  | { readonly kind: SetupKind; readonly name: string; readonly item: SetupItem; /** Settings it has that only this harness knows. */ readonly only: readonly string[] }
  | { readonly kind: SetupKind; readonly name: string; readonly item: null; readonly why: string };

/** The variables an item needs to find on each machine. */
export function variablesOf(item: SetupItem): string[] {
  if (item.kind !== 'mcp-server') return [];
  return [...new Set([...JSON.stringify(item.server).matchAll(REFERENCE)].map((match) => match[1] ?? ''))].toSorted();
}

/**
 * Text that is the same for two items exactly when they are the same. Items are compared by
 * this, and it is what Kaldero remembers having written.
 */
export function canonical(item: SetupItem): string {
  const sorted = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sorted);
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([key, each]) => [key, sorted(each)]));
  };
  return JSON.stringify(sorted(item));
}

export const idOf = (kind: SetupKind, name: string): string => `${kind}/${name}`;

/** One item, as it is stored and synced: its content is one field, so two devices' edits of one item never mix. */
const stored = z
  .object({
    /** The kind and the name, so that the same item made on two devices is one item. */
    id: z.string(),
    kind: z.enum(setupKinds),
    name: itemName,
    /**
     * The `SetupItem`, as JSON, or null once the person removed it. The record itself stays: a
     * deleted ID can never be used again, and a person may want a name back.
     */
    content: z.string().nullable(),
    /** The harnesses that don't get it, as a JSON array. */
    off: z.string(),
  })
  .refine((record) => record.id === idOf(record.kind, record.name), 'An item’s ID is its kind and its name.');

export type SetupItemRecord = z.infer<typeof stored>;

const harnessList = z.array(z.enum(harnessIds));

/** What a record holds, when it was not removed. Null for one that can't be read, which a newer version of the app may have written. */
export function openRecord(record: SetupItemRecord & { readonly content: string }): { item: SetupItem; off: readonly HarnessId[] } | null {
  try {
    const item = setupItem.parse(JSON.parse(record.content));
    return item.kind === record.kind && item.name === record.name ? { item, off: harnessList.parse(JSON.parse(record.off)) } : null;
  } catch {
    return null;
  }
}

export const toRecord = (item: SetupItem, off: readonly HarnessId[]): SetupItemRecord => ({ id: idOf(item.kind, item.name), kind: item.kind, name: item.name, content: JSON.stringify(item), off: JSON.stringify([...off].toSorted()) });

export const removedRecord = (kind: SetupKind, name: string): SetupItemRecord => ({ id: idOf(kind, name), kind, name, content: null, off: '[]' });

/**
 * What the sync engine knows about setup items. Nothing else is needed for them to sync.
 * When the fields change, run the `migration` generator: it raises `schemaVersion` and adds the
 * upcaster that lets changes written before still be read.
 */
export const setupItemDefinition = defineEntity({
  name: 'setup-item',
  schemaVersion: 1,
  keyOf: (record: SetupItemRecord) => record.id,
  parse: (input): SetupItemRecord => stored.parse(input),
  upcasters: {},
});
