// An MCP server for any app. It has no tools of its own: every method of the modules it is
// given is one, described by the method's own description and input schema. So an agent can
// use a new feature the moment it exists.
import { createMcpHandler, fromJsonSchema, McpServer, type CallToolResult, type JsonSchemaType, type McpServerFactory } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { Handle, NamedMethod } from '@konjir/client-api';
import { bytes, toText, type Caller, type SignIn } from '@konjir/core';

export interface McpOptions {
  /** What the server is called, and its version. An agent's host shows both. */
  readonly name: string;
  readonly version: string;
  /** What the app is and what its tools are for, told to the agent once. */
  readonly instructions: string;
  /** The methods to make tools of: `methodsOf(modules)`. */
  readonly methods: readonly NamedMethod[];
  /** The handler `compose` makes. It checks every call, as it does for every front end. */
  readonly handle: Handle;
}

/** `storage.exportData` is the tool `storage-export-data`: a name every agent's host takes. */
const toolOf = (method: NamedMethod): string => method.name.replaceAll('.', '-').replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

type JsonSchema = { readonly contentEncoding?: unknown; readonly properties?: Readonly<Record<string, JsonSchema>>; readonly items?: JsonSchema };

/** A method's input as JSON Schema. An agent writes text, so a field of bytes is asked for as base64. */
function schemaOf(method: NamedMethod): JsonSchemaType {
  const schema: unknown = method.input.toJSONSchema({
    io: 'input',
    unrepresentable: 'any',
    override({ zodSchema, jsonSchema }) {
      if (Object.is(zodSchema, bytes)) Object.assign(jsonSchema, { type: 'string', contentEncoding: 'base64', description: 'Bytes, as base64.' });
    },
  });
  // zod and the MCP SDK each have a type of their own for a JSON Schema document.
  return schema as JsonSchemaType;
}

/** What an agent sent, with each field its schema asked for as base64 turned into bytes. Text that is not base64 is left for the handler to refuse. */
function withBytes(value: unknown, schema: JsonSchema | undefined): unknown {
  if (schema === undefined) return value;
  if (schema.contentEncoding === 'base64' && typeof value === 'string') return /^[A-Za-z0-9+/]*={0,2}$/.test(value) && value.length % 4 === 0 ? new Uint8Array(Buffer.from(value, 'base64')) : value;
  if (Array.isArray(value)) return value.map((each) => withBytes(each, schema.items));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([name, each]) => [name, withBytes(each, schema.properties?.[name])]));
}

const text = (said: string, isError = false): CallToolResult => ({ content: [{ type: 'text', text: said }], ...(isError ? { isError } : {}) });

/**
 * Makes the server for one caller. They are shown the tools they may call and no others, and
 * each call is still checked by the handler.
 */
function serverFor(caller: Caller, { name, version, instructions, methods, handle }: McpOptions): McpServer {
  const server = new McpServer({ name, version }, { instructions });
  for (const method of methods.filter((each) => each.access(caller))) {
    const schema = schemaOf(method);
    server.registerTool(toolOf(method), { description: method.description, inputSchema: fromJsonSchema(schema) }, async (input) => {
      const reply = await handle(method.name, withBytes(input, schema as JsonSchema), caller);
      // A result is JSON. Bytes in it are written as `{ "~": "bytes", "base64": "…" }`.
      if (reply.ok) return text(reply.value === undefined ? 'Done.' : toText(reply.value));
      return text(reply.error.code === null ? reply.error.message : `${reply.error.message} (${reply.error.code})`, true);
    });
  }
  return server;
}

/** Something that is serving, and can be told to stop. */
export interface Serving {
  close(): Promise<void>;
}

/**
 * Serves over this process's standard input and output, to the agent that started it. Every
 * call is made as `caller`: on a person's own device, `deviceOwner`. Standard output carries
 * the protocol from here on, so nothing else may write to it.
 */
export function mcpOverStdio(options: McpOptions & { readonly caller: Caller }): Serving {
  return serveStdio(() => serverFor(options.caller, options));
}

/**
 * Serves over HTTP: give `fetch` each request to the address the server is to have, such as
 * `/mcp`. Who is calling is found by `signIn`, from the token in the request's `Authorization`
 * header, as it is for every call to a server.
 */
export function mcpOverHttp(options: McpOptions & { readonly signIn: SignIn }): Serving & { fetch(request: Request): Promise<Response> } {
  const factory: McpServerFactory = async ({ requestInfo }) => {
    const token = /^Bearer +(\S+)$/i.exec(requestInfo?.headers.get('authorization') ?? '')?.[1] ?? null;
    return serverFor(await options.signIn.callerOf(token), options);
  };
  const { fetch, close } = createMcpHandler(factory);
  return { fetch: (request) => fetch(request), close };
}
