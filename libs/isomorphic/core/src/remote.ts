import { z } from './zod.ts';
import { bytes, defineModule, method, type ApiOf, type Caller } from './module.ts';
import type { Hasher } from './ports/hasher.ts';
import { assertRemotePath, assertRemotePrefix, type RemoteStore } from './ports/remote-store.ts';

// A server as the place devices sync through. Each person who signs in has files of their own
// in the server's store, which their devices read and write with the same four operations
// every remote has. The server never looks inside a file, so it needs no knowledge of the app.

/** What these methods need: somewhere to keep the files, and a way to name each person's part of it. */
export interface RemotePorts {
  readonly remoteStore: RemoteStore;
  readonly hasher: Hasher;
}

/** The most files one call lists. */
const MAX_LISTED = 1000;

/** Where a person's files are kept. Their id may hold anything, so the folder is named by its hash. */
const homeOf = async ({ hasher }: RemotePorts, caller: Caller): Promise<string> => `people/${await hasher.sha256(new TextEncoder().encode(caller.id ?? ''))}`;

const at = z.strictObject({ path: z.string() });

export const remote = defineModule({
  list: method({
    description: 'Lists the paths of the caller’s files that start with a prefix, in ascending order, a page at a time.',
    input: z.strictObject({ prefix: z.string(), after: z.string().optional(), limit: z.number().int().min(1).max(MAX_LISTED).optional() }),
    async run(ports: RemotePorts, { prefix, after, limit = MAX_LISTED }, caller) {
      assertRemotePrefix(prefix);
      const home = await homeOf(ports, caller);
      const items: { key: string; cursor: string }[] = [];
      for await (const { key, cursor } of ports.remoteStore.list(`${home}/${prefix}`, after)) {
        if (items.length === limit) return { items, more: true };
        items.push({ key: key.slice(home.length + 1), cursor });
      }
      return { items, more: false };
    },
  }),
  get: method({
    description: 'Gives one of the caller’s files, or null when there is none at the path.',
    input: at,
    async run(ports: RemotePorts, { path }, caller) {
      assertRemotePath(path);
      return { file: await ports.remoteStore.get(`${await homeOf(ports, caller)}/${path}`) };
    },
  }),
  createIfAbsent: method({
    description: 'Keeps a file for the caller unless there is one at the path already, and says which happened. A file is never overwritten.',
    input: z.strictObject({ path: z.string(), file: bytes }),
    async run(ports: RemotePorts, { path, file }, caller) {
      assertRemotePath(path);
      return ports.remoteStore.createIfAbsent(`${await homeOf(ports, caller)}/${path}`, file);
    },
  }),
  delete: method({
    description: 'Removes one of the caller’s files. Does nothing when there is none at the path.',
    input: at,
    async run(ports: RemotePorts, { path }, caller) {
      assertRemotePath(path);
      await ports.remoteStore.delete(`${await homeOf(ports, caller)}/${path}`);
    },
  }),
});

/** What a device calls: `createClient<ServerApi>(…).remote`. `serverRemoteStore` in `adapters-standard` makes a `RemoteStore` of it. */
export type RemoteApi = ApiOf<{ remote: typeof remote }>['remote'];
