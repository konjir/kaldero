import type { SetupEntry, SetupItem, SetupKind } from '../features/setup-item/setup-item.ts';

/** The harnesses Kaldero knows. Each is an adapter that passes `harnessContract`. */
export const harnessIds = ['claude-code', 'codex', 'copilot', 'opencode'] as const;
export type HarnessId = (typeof harnessIds)[number];

/** One agent session on this machine, whoever started it. */
export interface SessionSummary {
  readonly id: string;
  /** What it is called in its harness, or the first thing that was asked. */
  readonly title: string;
  /** The folder the agent works in. */
  readonly folder: string;
  /** When it was last written to, in milliseconds since 1970. */
  readonly updatedAt: number;
}

/** One step of a session. What a tool gave back is left out: it is long, and the harness has it. */
export interface SessionEntry {
  readonly from: 'person' | 'agent' | 'tool';
  /** What was said, or for a tool, its name and what it was asked to do. */
  readonly text: string;
  /** In milliseconds since 1970. Null when the harness didn't say. */
  readonly at: number | null;
  /** The files a tool was asked to write, as the harness names them. */
  readonly files: readonly string[];
}

export interface Session extends SessionSummary {
  readonly entries: readonly SessionEntry[];
  /** The file or database the harness keeps it in. */
  readonly source: string;
}

/**
 * What an agent may do with nobody there to ask:
 * - `read`: look, and change nothing.
 * - `edit`: change files in its folder too.
 * - `full`: anything, without asking.
 */
export type Permission = 'read' | 'edit' | 'full';

export interface Launch {
  /** The session to go on with, or null for a new one. */
  readonly sessionId: string | null;
  /** An ID for a new session. A harness that chooses its own ignores it. */
  readonly newId: string;
  readonly folder: string;
  readonly prompt: string;
  readonly permission: Permission;
  readonly model: string | undefined;
}

/** A program to run. Nothing in it is read by a command shell. */
export interface Command {
  readonly program: string;
  readonly args: readonly string[];
  /** Given to the program as its standard input, so that a prompt is never mistaken for a flag. */
  readonly input: string;
  readonly folder: string;
  /** Variables to add to the person's own. */
  readonly env: Readonly<Record<string, string>>;
}

/** A program to run for a session. */
export interface LaunchCommand extends Command {
  /** The session's ID, when it is settled before the program starts. */
  readonly sessionId: string | null;
}

/**
 * One program that runs agents, such as Claude Code. Everything that is particular to it is
 * behind this: where it keeps its sessions, how it is started and what its settings look like.
 */
export interface Harness {
  readonly id: HarnessId;
  /** As people see it. */
  readonly name: string;
  /** What its program is called on the command line. */
  readonly program: string;

  /** The newest sessions first, and no more than `limit`. None when the harness was never used here. */
  sessions(limit: number): Promise<readonly SessionSummary[]>;
  /** The whole of one session, oldest entry first, or null when there is none with this ID. */
  session(id: string): Promise<Session | null>;

  /** How to start a session, or go on with one, with nobody at the keyboard. */
  launch(launch: Launch): LaunchCommand;
  /** What a person types in a terminal to open a session in the harness itself. */
  openCommand(session: Pick<SessionSummary, 'id'>): readonly string[];
  /** The session's ID, from what the program printed so far. Null until it has said. */
  sessionIdIn(output: string): string | null;

  /** Every skill, MCP server and agent in the harness's settings for this person. */
  setup(): Promise<readonly SetupEntry[]>;
  /** Why the harness can't have this item, in words for a person, or null when it can. */
  cannot(item: SetupItem): string | null;
  /**
   * Writes one item, in place of one with the same kind and name. Everything else in the
   * harness's settings stays as it was, and so do settings of the item that only this harness has.
   */
  write(item: SetupItem): Promise<void>;
  /** Removes one item. Nothing happens when it isn't there. */
  remove(kind: SetupKind, name: string): Promise<void>;
}
