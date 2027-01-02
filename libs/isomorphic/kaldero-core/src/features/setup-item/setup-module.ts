import { defineModule, MAX_PAGE_SIZE, method, PortError, z } from '@konjir/core';
import { put } from '@konjir/sync';
import { personOnly } from '../../app/callers.ts';
import type { AppPorts } from '../../app/ports.ts';
import { harnessIds, type Harness, type HarnessId } from '../../ports/harness.ts';
import { planFor, writtenKey, type PlanStep, type Wanted, type Written } from './plan.ts';
import { canonical, idOf, itemName, openRecord, removedRecord, setupItem, setupItemDefinition, setupKinds, toRecord, variablesOf, type SetupItem } from './setup-item.ts';

type Needs = Pick<AppPorts, 'sessions' | 'harnesses' | 'notes'>;

const WRITTEN = 'setup-written';

const which = z.object({ kind: z.enum(setupKinds), name: itemName });
const inHarness = which.extend({ harness: z.enum(harnessIds) });

/** An item, where it goes, and the variables each machine must have for it. */
export interface ListedItem extends Wanted {
  readonly id: string;
  readonly variables: readonly string[];
}

export interface SetupStatus {
  readonly steps: readonly PlanStep[];
  /** Harnesses whose settings could not be read, and why. Nothing is written to them. */
  readonly problems: readonly { readonly harness: HarnessId; readonly message: string }[];
}

async function readWritten({ notes }: Pick<Needs, 'notes'>): Promise<Written> {
  const text = await notes.read(WRITTEN);
  if (text === null) return {};
  try {
    return z.record(z.string(), z.string()).parse(JSON.parse(text));
  } catch {
    // Without its memory Kaldero takes nothing for its own, so it asks before it replaces anything.
    return {};
  }
}

/** Changes what is remembered as written. Null forgets. */
async function remember(needs: Pick<Needs, 'notes'>, harness: HarnessId, id: string, text: string | null): Promise<void> {
  const { [writtenKey(harness, id)]: _before, ...rest } = await readWritten(needs);
  await needs.notes.write(WRITTEN, JSON.stringify(text === null ? rest : { ...rest, [writtenKey(harness, id)]: text }));
}

async function itemsOf({ sessions }: Pick<Needs, 'sessions'>): Promise<Wanted[]> {
  const repository = sessions.current().repository(setupItemDefinition);
  const all: Wanted[] = [];
  let after: string | undefined;
  do {
    const page = await repository.list({ limit: MAX_PAGE_SIZE, after });
    for (const record of page.items) {
      const { content } = record;
      if (content === null) continue;
      const opened = openRecord({ ...record, content });
      // To leave it out would have it taken for removed, and its copies deleted.
      if (opened === null) throw new PortError('invalid', `The ${record.kind} "${record.name}" can’t be read by this version of Kaldero. Update it on this machine.`);
      all.push(opened);
    }
    after = page.next ?? undefined;
  } while (after !== undefined);
  return all;
}

async function statusOf(needs: Needs): Promise<SetupStatus> {
  const [wanted, written] = await Promise.all([itemsOf(needs), readWritten(needs)]);
  const problems: { harness: HarnessId; message: string }[] = [];
  const steps = await Promise.all(
    needs.harnesses.map(async (harness) => {
      try {
        return planFor(harness, wanted, await harness.setup(), written);
      } catch (error) {
        problems.push({ harness: harness.id, message: error instanceof PortError ? error.message : `${harness.name}’s settings could not be read.` });
        return [];
      }
    }),
  );
  return { steps: steps.flat(), problems };
}

function find(harnesses: readonly Harness[], id: HarnessId): Harness {
  const found = harnesses.find((each) => each.id === id);
  if (found === undefined) throw new PortError('unavailable', 'Kaldero can’t reach harnesses from here. Use the desktop app, the command line or the VS Code extension.');
  return found;
}

async function wantedItem(needs: Needs, id: string): Promise<Wanted | undefined> {
  return (await itemsOf(needs)).find(({ item }) => idOf(item.kind, item.name) === id);
}

async function writeTo(needs: Needs, harness: Harness, item: SetupItem): Promise<void> {
  await harness.write(item);
  await remember(needs, harness.id, idOf(item.kind, item.name), canonical(item));
}

const saved = z.object({ item: setupItem, off: z.array(z.enum(harnessIds)).optional() });

/**
 * One setup for every harness: skills, MCP servers and agents, each written once. They sync
 * like everything else in the app. Writing them into the harnesses of a machine is `apply`, and
 * only what Kaldero wrote itself is ever replaced without asking.
 */
export const setup = defineModule({
  list: method({
    description: 'Lists the skills, MCP servers and agents in the shared setup, which harnesses each is off for, and the environment variables each needs.',
    input: z.object({}),
    run: async (needs: Needs): Promise<ListedItem[]> => (await itemsOf(needs)).map(({ item, off }) => ({ id: idOf(item.kind, item.name), item, off, variables: variablesOf(item) })),
  }),

  save: method({
    description: 'Adds a skill, MCP server or agent to the shared setup, or replaces the one with its kind and name. "off" lists harnesses that don’t get it. Nothing reaches a harness until "apply".',
    input: saved,
    access: personOnly,
    async run(needs: Needs, { item, off }): Promise<void> {
      const before = off === undefined ? (await wantedItem(needs, idOf(item.kind, item.name)))?.off : off;
      await put(needs.sessions.current().space, setupItemDefinition, toRecord(item, before ?? []));
    },
  }),

  remove: method({
    description: 'Removes an item from the shared setup. The next "apply" removes it from each harness, unless it was changed there.',
    input: which,
    access: personOnly,
    async run(needs: Needs, { kind, name }): Promise<void> {
      if ((await wantedItem(needs, idOf(kind, name))) === undefined) throw new PortError('invalid', 'That item is not in the shared setup.');
      await put(needs.sessions.current().space, setupItemDefinition, removedRecord(kind, name));
    },
  }),

  status: method({
    description: 'Compares the shared setup with what each harness on this machine has, and says what "apply" would do. It changes nothing.',
    input: z.object({}),
    run: (needs: Needs): Promise<SetupStatus> => statusOf(needs),
  }),

  apply: method({
    description: 'Brings every harness on this machine in line with the shared setup. What was changed in a harness by hand is left, for "replace" or "keep" to settle.',
    input: z.object({}),
    access: personOnly,
    async run(needs: Needs): Promise<SetupStatus> {
      const { steps, problems } = await statusOf(needs);
      const wanted = new Map((await itemsOf(needs)).map(({ item }) => [idOf(item.kind, item.name), item]));
      const failed: { harness: HarnessId; message: string }[] = [];
      // One after another: several of these may be in one file.
      for (const step of steps) {
        const harness = find(needs.harnesses, step.harness);
        const item = wanted.get(step.id);
        try {
          if ((step.standing === 'add' || step.standing === 'update') && item !== undefined) await writeTo(needs, harness, item);
          else if (step.standing === 'same' && item !== undefined) await remember(needs, harness.id, step.id, canonical(item));
          else if (step.standing === 'remove') {
            await harness.remove(step.kind, step.name);
            await remember(needs, harness.id, step.id, null);
          }
        } catch (error) {
          failed.push({ harness: harness.id, message: `${step.name}: ${error instanceof PortError ? error.message : 'it could not be written.'}` });
        }
      }
      const after = await statusOf(needs);
      return { steps: after.steps, problems: [...new Map([...problems, ...after.problems, ...failed].map((problem) => [`${problem.harness} ${problem.message}`, problem])).values()] };
    },
  }),

  replace: method({
    description: 'Writes an item from the shared setup over the one a harness has, whoever changed it there.',
    input: inHarness,
    access: personOnly,
    async run(needs: Needs, { harness: id, kind, name }): Promise<void> {
      const harness = find(needs.harnesses, id);
      const wanted = await wantedItem(needs, idOf(kind, name));
      if (wanted === undefined) throw new PortError('invalid', 'That item is no longer in the shared setup.');
      const why = harness.cannot(wanted.item);
      if (why !== null) throw new PortError('invalid', why);
      await writeTo(needs, harness, wanted.item);
    },
  }),

  keep: method({
    description: 'Takes a harness’s own version of an item into the shared setup, so that every other harness gets it too.',
    input: inHarness,
    access: personOnly,
    async run(needs: Needs, { harness: id, kind, name }): Promise<void> {
      const harness = find(needs.harnesses, id);
      const entry = (await harness.setup()).find((each) => each.kind === kind && each.name === name);
      if (entry === undefined) throw new PortError('invalid', `${harness.name} no longer has it.`);
      if (entry.item === null) throw new PortError('invalid', entry.why);
      const off = (await wantedItem(needs, idOf(kind, name)))?.off ?? [];
      await put(needs.sessions.current().space, setupItemDefinition, toRecord(entry.item, off.filter((each) => each !== id)));
      await remember(needs, id, idOf(kind, name), canonical(entry.item));
    },
  }),
});
