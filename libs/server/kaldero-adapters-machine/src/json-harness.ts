import type { Harness, SetupItem } from '@konjir/kaldero-core';
import { fileError } from './files.ts';
import { readAgents, readServers, readSkills, removeAgent, removeServer, removeSkill, writeAgent, writeServer, writeSkill, type AgentFolder, type ServerForm } from './items.ts';

/** Who a harness is run for: where their files are, and the variables that move them. */
export interface Person {
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

type Setup = Pick<Harness, 'setup' | 'write' | 'remove'>;

/** The settings of a harness that has a folder of skills, a folder of Markdown agents, and its MCP servers in JSON. Three of the four do. */
export function jsonSetup(name: string, { skills, agents, servers }: { readonly skills: string; readonly agents: AgentFolder; readonly servers: ServerForm }): Setup {
  return guarded(name, {
    setup: async () => (await Promise.all([readSkills(skills), readServers(servers), readAgents(agents)])).flat(),
    async write(item: SetupItem) {
      if (item.kind === 'skill') await writeSkill(skills, item);
      else if (item.kind === 'agent') await writeAgent(agents, item);
      else await writeServer(servers, item);
    },
    async remove(kind, itemName) {
      if (kind === 'skill') await removeSkill(skills, itemName);
      else if (kind === 'agent') await removeAgent(agents, itemName);
      else await removeServer(servers, itemName);
    },
  });
}

/** Has every failure of these come out as a `PortError` that names the harness. */
export function guarded(name: string, { setup, write, remove }: Setup): Setup {
  const fail = (error: unknown): never => {
    throw fileError(error, `${name}’s settings`);
  };
  return { setup: () => setup().catch(fail), write: (item) => write(item).catch(fail), remove: (kind, itemName) => remove(kind, itemName).catch(fail) };
}
