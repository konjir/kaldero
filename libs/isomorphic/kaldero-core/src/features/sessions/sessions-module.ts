import { defineModule, method, PortError, z } from '@konjir/core';
import { personOnly } from '../../app/callers.ts';
import type { AppPorts } from '../../app/ports.ts';
import { harnessIds, type Harness, type HarnessId, type Launch, type Session, type SessionSummary } from '../../ports/harness.ts';
import type { ProgramRun } from '../../ports/programs.ts';
import { handoffNote } from './handoff.ts';

type Needs = Pick<AppPorts, 'harnesses' | 'programs' | 'ids'>;

const harness = z.enum(harnessIds);
const which = z.object({ harness, id: z.string().min(1) });
const prompt = z.string().trim().min(1);
const model = z.string().trim().min(1).regex(/^[^-]/, 'A model’s name doesn’t begin with a hyphen.').optional();
const agentPermission = z.enum(['read', 'edit']).optional();
const personPermission = z.enum(['read', 'edit', 'full']).optional();

/** A session in a list: whose it is, and whether Kaldero has an agent working in it now. */
export interface ListedSession extends SessionSummary {
  readonly harness: HarnessId;
  /** The run Kaldero has going in it, or null. A session at work in a terminal is not known to be. */
  readonly run: string | null;
}

export interface SessionList {
  readonly sessions: readonly ListedSession[];
  /** Harnesses whose sessions could not be read, and why. The others are still listed. */
  readonly problems: readonly { readonly harness: HarnessId; readonly message: string }[];
}

/** An agent that Kaldero started. */
export interface SessionRun {
  readonly id: string;
  readonly harness: HarnessId;
  /** Null until the harness has said, which takes a moment for some. */
  readonly sessionId: string | null;
  readonly folder: string;
  readonly startedAt: number;
  readonly running: boolean;
  /** Null while it runs, and when Kaldero was closed as it ended. 0 is success. */
  readonly exitCode: number | null;
}

export interface HarnessStatus {
  readonly id: HarnessId;
  readonly name: string;
  /** Whether its program is on this machine. */
  readonly installed: boolean;
}

const noteShape = z.object({ harness, sessionId: z.string().nullable(), folder: z.string() });
type Note = z.infer<typeof noteShape>;

function find(harnesses: readonly Harness[], id: HarnessId): Harness {
  const found = harnesses.find((each) => each.id === id);
  if (found === undefined) throw new PortError('unavailable', 'Kaldero can’t reach harnesses from here. Use the desktop app, the command line or the VS Code extension.');
  return found;
}

async function existing(harnesses: readonly Harness[], id: HarnessId, sessionId: string): Promise<{ from: Harness; session: Session }> {
  const from = find(harnesses, id);
  const session = await from.session(sessionId);
  if (session === null) throw new PortError('invalid', `${from.name} has no session ${sessionId} on this machine.`);
  return { from, session };
}

async function toRun({ harnesses, programs }: Needs, run: ProgramRun): Promise<SessionRun | null> {
  let note: Note;
  try {
    note = noteShape.parse(JSON.parse(run.note));
  } catch {
    // Written by another version of the app, which is no reason to hide the rest.
    return null;
  }
  const sessionId = note.sessionId ?? harnesses.find((each) => each.id === note.harness)?.sessionIdIn(await programs.output(run.id)) ?? null;
  return { id: run.id, harness: note.harness, sessionId, folder: note.folder, startedAt: run.startedAt, running: run.running, exitCode: run.exitCode };
}

async function runsOf(needs: Needs): Promise<SessionRun[]> {
  const runs = await Promise.all((await needs.programs.list()).map((run) => toRun(needs, run)));
  return runs.filter((run) => run !== null);
}

async function launch(needs: Needs, id: HarnessId, request: Omit<Launch, 'newId'>): Promise<SessionRun> {
  const target = find(needs.harnesses, id);
  if (request.sessionId !== null) {
    const busy = (await runsOf(needs)).find((run) => run.running && run.harness === id && run.sessionId === request.sessionId);
    if (busy !== undefined) throw new PortError('unavailable', 'An agent is already working in that session. Wait for it, or stop it first.');
  }
  const runId = needs.ids.next();
  const { sessionId, ...command } = target.launch({ ...request, newId: runId });
  const note: Note = { harness: id, sessionId, folder: request.folder };
  const run = await toRun(needs, await needs.programs.start(runId, command, JSON.stringify(note)));
  if (run === null) throw new PortError('unknown', 'The session could not be followed after it started.');
  return run;
}

const startInput = z.object({ harness, folder: z.string().min(1), prompt, model });
const sendInput = which.extend({ prompt, model });
const handOffInput = which.extend({ to: harness, next: prompt.optional(), model });

async function start(needs: Needs, input: z.infer<typeof startInput>, permission: Launch['permission']): Promise<SessionRun> {
  return launch(needs, input.harness, { sessionId: null, folder: input.folder, prompt: input.prompt, permission, model: input.model });
}

async function send(needs: Needs, input: z.infer<typeof sendInput>, permission: Launch['permission']): Promise<SessionRun> {
  const { session } = await existing(needs.harnesses, input.harness, input.id);
  return launch(needs, input.harness, { sessionId: session.id, folder: session.folder, prompt: input.prompt, permission, model: input.model });
}

async function handOff(needs: Needs, input: z.infer<typeof handOffInput>, permission: Launch['permission']): Promise<SessionRun> {
  const { from, session } = await existing(needs.harnesses, input.harness, input.id);
  return launch(needs, input.to, { sessionId: null, folder: session.folder, prompt: handoffNote(session, from.name, input.next), permission, model: input.model });
}

const quote = (word: string): string => (/^[\w./:=@-]+$/.test(word) ? word : `'${word.replaceAll("'", String.raw`'\''`)}'`);

/**
 * Every agent session on this machine, whichever harness it belongs to. The harness keeps the
 * session and Kaldero reads it there, so there is no second copy to fall behind.
 */
export const sessions = defineModule({
  harnesses: method({
    description: 'Lists the harnesses Kaldero knows, and says which are installed on this machine.',
    input: z.object({}),
    run: ({ harnesses, programs }: Needs): Promise<HarnessStatus[]> => Promise.all(harnesses.map(async ({ id, name, program }) => ({ id, name, installed: await programs.has(program) }))),
  }),

  list: method({
    description: 'Lists the agent sessions on this machine, the newest first, whichever harness or terminal started them.',
    input: z.object({ harness: harness.optional(), folder: z.string().optional(), limit: z.number().int().min(1).max(200).optional() }),
    async run(needs: Needs, { harness: only, folder, limit = 50 }): Promise<SessionList> {
      const problems: { harness: HarnessId; message: string }[] = [];
      const asked = needs.harnesses.filter((each) => only === undefined || each.id === only);
      const working = new Map((await runsOf(needs)).filter((run) => run.running && run.sessionId !== null).map((run) => [`${run.harness} ${run.sessionId}`, run.id]));
      const found = await Promise.all(
        asked.map(async (each): Promise<ListedSession[]> => {
          try {
            // A folder is looked for among more than are shown, since most are somewhere else.
            const all = await each.sessions(folder === undefined ? limit : 1_000);
            return all.map((session) => ({ ...session, harness: each.id, run: working.get(`${each.id} ${session.id}`) ?? null }));
          } catch (error) {
            problems.push({ harness: each.id, message: error instanceof PortError ? error.message : `${each.name}’s sessions could not be read.` });
            return [];
          }
        }),
      );
      const sorted = found
        .flat()
        .filter((session) => folder === undefined || session.folder === folder)
        .toSorted((a, b) => b.updatedAt - a.updatedAt);
      return { sessions: sorted.slice(0, limit), problems };
    },
  }),

  get: method({
    description: 'Gives one session: what was said, and what the agent did. Long sessions give their newest entries.',
    input: which.extend({ last: z.number().int().min(1).max(5_000).optional() }),
    async run(needs: Needs, { harness: id, id: sessionId, last = 200 }): Promise<Session & { harness: HarnessId; openWith: string; earlier: number }> {
      const { from, session } = await existing(needs.harnesses, id, sessionId);
      const openWith = `cd ${quote(session.folder)} && ${from.openCommand(session).map(quote).join(' ')}`;
      return { ...session, harness: id, openWith, entries: session.entries.slice(-last), earlier: Math.max(0, session.entries.length - last) };
    },
  }),

  start: method({
    description: 'Starts an agent on a task in a folder, and gives the run to follow it by. With "read" it changes nothing; with "edit" it may change files in the folder. It can’t ask questions.',
    input: startInput.extend({ permission: agentPermission }),
    run: (needs: Needs, { permission = 'read', ...input }): Promise<SessionRun> => start(needs, input, permission),
  }),

  send: method({
    description: 'Says something more in a session that is there already, and lets its agent work on it. Permission is as for "start".',
    input: sendInput.extend({ permission: agentPermission }),
    run: (needs: Needs, { permission = 'read', ...input }): Promise<SessionRun> => send(needs, input, permission),
  }),

  handoffNote: method({
    description: 'Writes the note that lets another agent take over a session: the goal, what was said last, the files changed and what is next.',
    input: which.extend({ next: prompt.optional() }),
    async run(needs: Needs, { harness: id, id: sessionId, next }): Promise<string> {
      const { from, session } = await existing(needs.harnesses, id, sessionId);
      return handoffNote(session, from.name, next);
    },
  }),

  handOff: method({
    description: 'Carries a session on in another harness: starts an agent there, in the same folder, with a note of what was done. The first session stays as it is.',
    input: handOffInput.extend({ permission: agentPermission }),
    run: (needs: Needs, { permission = 'read', ...input }): Promise<SessionRun> => handOff(needs, input, permission),
  }),

  /** The same three for the person alone, who may also let an agent do anything. */
  startAs: method({
    description: 'Starts an agent as "start" does, with any permission. "full" lets it do anything without asking.',
    input: startInput.extend({ permission: personPermission }),
    access: personOnly,
    run: (needs: Needs, { permission = 'read', ...input }): Promise<SessionRun> => start(needs, input, permission),
  }),

  sendAs: method({
    description: 'Goes on with a session as "send" does, with any permission.',
    input: sendInput.extend({ permission: personPermission }),
    access: personOnly,
    run: (needs: Needs, { permission = 'read', ...input }): Promise<SessionRun> => send(needs, input, permission),
  }),

  handOffAs: method({
    description: 'Hands a session to another harness as "handOff" does, with any permission.',
    input: handOffInput.extend({ permission: personPermission }),
    access: personOnly,
    run: (needs: Needs, { permission = 'read', ...input }): Promise<SessionRun> => handOff(needs, input, permission),
  }),

  runs: method({
    description: 'Lists the agents Kaldero started, the newest first, and says which are still working.',
    input: z.object({}),
    run: (needs: Needs): Promise<SessionRun[]> => runsOf(needs),
  }),

  output: method({
    description: 'Gives what a run’s program printed, errors included. This is where to look when a run failed.',
    input: z.object({ run: z.string().min(1) }),
    run: ({ programs }: Needs, { run }): Promise<string> => programs.output(run),
  }),

  stop: method({
    description: 'Stops an agent that Kaldero started. Its session stays, and can be gone on with.',
    input: z.object({ run: z.string().min(1) }),
    run: ({ programs }: Needs, { run }): Promise<void> => programs.stop(run),
  }),
});
