import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { compose, methodsOf } from '@konjir/client-api';
import { anyone, bytes, defineModule, method, nobody, PortError, type SignIn } from '@konjir/core';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { mcpOverHttp } from '../src/index.ts';

const modules = {
  notes: defineModule({
    count: method({ description: 'Says how many notes there are.', input: z.strictObject({}), access: anyone, run: async (_needs: object) => ({ notes: 3 }) }),
    create: method({ description: 'Makes a note.', input: z.strictObject({ title: z.string(), pinned: z.boolean().optional() }), run: async (_needs: object, input, caller) => ({ ...input, owner: caller.id }) }),
    attachFile: method({ description: 'Keeps a file with a note.', input: z.strictObject({ id: z.string(), file: bytes, more: z.array(bytes).optional() }), run: async (_needs: object, { file, more = [] }) => ({ sizes: [file, ...more].map((each) => each.length), back: file.toReversed() }) }),
    forget: method({ description: 'Removes a note.', input: z.strictObject({ id: z.string() }), run: async (_needs: object): Promise<void> => undefined }),
    purge: method({ description: 'Removes every note.', input: z.strictObject({}), access: (caller) => caller.claims['role'] === 'admin', run: async (_needs: object) => ({ removed: 3 }) }),
    fail: method({
      description: 'Fails.',
      input: z.strictObject({}),
      run: async (_needs: object): Promise<never> => {
        throw new PortError('read-only', 'The notes can’t be changed right now.');
      },
    }),
  }),
};

const signIn: SignIn = {
  callerOf: async (token) => (token === 'ada-token' ? { id: 'ada', claims: {} } : token === 'root-token' ? { id: 'root', claims: { role: 'admin' } } : nobody),
};
const host = mcpOverHttp({ name: 'notes', version: '1.2.3', instructions: 'Keeps notes.', methods: methodsOf(modules), handle: compose(modules, {}), signIn });
const clients: Client[] = [];
afterAll(async () => {
  await Promise.all(clients.map((client) => client.close()));
  await host.close();
});

/** An agent's side, joined to the host with no network between them. */
async function agent(token: string | null): Promise<Client> {
  const client = new Client({ name: 'test-agent', version: '1.0.0' });
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(new URL('http://notes.example/mcp'), { fetch: (url, request) => host.fetch(new Request(url, request)), requestInit: token === null ? {} : { headers: { authorization: `Bearer ${token}` } } }));
  return client;
}
const names = async (token: string | null): Promise<string[]> => (await (await agent(token)).listTools()).tools.map((tool) => tool.name);
const said = async (client: Client, name: string, input: Record<string, unknown> = {}): Promise<{ text: unknown; isError: boolean }> => {
  const result = await client.callTool({ name, arguments: input });
  const [first] = result.content;
  return { text: first?.type === 'text' ? first.text : first, isError: result.isError === true };
};

describe('an app’s modules as the tools of an MCP server', () => {
  it('says what it is, and has a tool for each method with its description and input', async () => {
    const client = await agent('ada-token');
    expect(client.getServerVersion()).toMatchObject({ name: 'notes', version: '1.2.3' });
    expect(client.getInstructions()).toBe('Keeps notes.');
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(['notes-count', 'notes-create', 'notes-attach-file', 'notes-forget', 'notes-fail']);
    expect(tools[1]).toMatchObject({ description: 'Makes a note.', inputSchema: { type: 'object', properties: { title: { type: 'string' }, pinned: { type: 'boolean' } }, required: ['title'], additionalProperties: false } });
  });

  it('shows a caller only the tools they may call', async () => {
    expect(await names(null)).toEqual(['notes-count']);
    expect(await names('made-up')).toEqual(['notes-count']);
    expect(await names('root-token')).toContain('notes-purge');
  });

  it('runs a call as who the token says, and gives the result as JSON', async () => {
    expect(await said(await agent(null), 'notes-count')).toEqual({ text: '{"notes":3}', isError: false });
    expect(await said(await agent('ada-token'), 'notes-create', { title: 'Milk', pinned: true })).toEqual({ text: '{"title":"Milk","pinned":true,"owner":"ada"}', isError: false });
    expect(await said(await agent('root-token'), 'notes-purge')).toEqual({ text: '{"removed":3}', isError: false });
    expect(await said(await agent('ada-token'), 'notes-forget', { id: 'n1' })).toEqual({ text: 'Done.', isError: false });
  });

  it('takes bytes as base64, wherever the input has them, and gives bytes back marked as base64', async () => {
    const client = await agent('ada-token');
    const attach = (await client.listTools()).tools.find((tool) => tool.name === 'notes-attach-file');
    expect(attach?.inputSchema.properties?.['file']).toEqual({ type: 'string', contentEncoding: 'base64', description: 'Bytes, as base64.' });
    expect(await said(client, 'notes-attach-file', { id: 'n1', file: 'AQID', more: ['', '/w=='] })).toEqual({ text: '{"sizes":[3,0,1],"back":{"~":"bytes","base64":"AwIB"}}', isError: false });
    expect(await said(client, 'notes-attach-file', { id: 'n1', file: 'not base64!' })).toEqual({ text: 'The input of notes.attachFile is not valid: file. (invalid-input)', isError: true });
  });

  it('tells the agent what went wrong, so that it can try again', async () => {
    const client = await agent('ada-token');
    expect(await said(client, 'notes-fail')).toEqual({ text: 'The notes can’t be changed right now. (read-only)', isError: true });
    const wrong = await said(client, 'notes-create', { title: 5 });
    expect([wrong.isError, String(wrong.text).includes('title')]).toEqual([true, true]);
  });

  it('refuses a tool the caller was not shown', async () => {
    await expect((await agent('ada-token')).callTool({ name: 'notes-purge', arguments: {} })).rejects.toThrow('notes-purge');
    await expect((await agent(null)).callTool({ name: 'notes-create', arguments: { title: 'Milk' } })).rejects.toThrow('notes-create');
  });
});
