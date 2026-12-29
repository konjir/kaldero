# MCP apps

Each folder here is an app as an MCP server: a Node program that an agent's host starts, and that gives the agent the app's methods as tools over standard input and output.

- An app is a composition root. `src/compose.ts` is the one place that chooses adapters. The tools themselves come from `libs/server/mcp`, which makes one of every method of the app's modules, from the method's description and input schema. So a new feature needs nothing here. What an agent reads is the method's `description`: write it for a reader who has nothing else.
- The agent was started by the person whose device this is, so every call is made as `deviceOwner`.
- It shares its data with every other shell of the app that runs on the machine. Whichever started first holds the data, and this one asks it. Never open the data any other way.
- Standard output carries the protocol. Write nothing else to it, and no log.
- The code runs on Node, so it may use what `libs/server` may: Node's own modules, and no Bun, Electron or DOM.
- Tests are in `test` and run with Vitest, on Node, against the built server, with a real MCP client.

An agent's host is told of it like this, after `bunx nx build @konjir/starter-mcp`:

```json
{ "mcpServers": { "starter": { "command": "node", "args": ["<this repository>/apps/mcp/starter/dist/mcp.mjs"] } } }
```

The app's server gives its own modules to agents over HTTP, at `/mcp`: see `apps/server/AGENTS.md`.
