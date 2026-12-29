# Server apps

Each folder here is an app as a program that Node starts and keeps running. `starter` is the app's server: its server modules over HTTP.

- An app is a composition root. `src/compose.ts` is the one place that chooses adapters. Every method of `serverModules` is served by `httpHost` in `libs/isomorphic/http`, at one address that takes JSON-RPC. So a new method needs nothing here: no route, no controller. The same methods are MCP tools for agents at `/mcp`, from `libs/server/mcp`.
- Who is calling is found by the `SignIn` port, from the token in each call's `Authorization` header, and a method's `access` rule decides whether they may. Never read a header or check a token anywhere else.
- The `remote` module keeps each signed-in person's files apart, so that their devices can sync through the server. It never reads what is in one. Files are under `DATA_FOLDER`.
- Settings come from environment variables, listed with what each is for in `src/config.ts`. `readConfig` checks them once, and the server does not start without them. Never read `process.env` anywhere else.
- Logs go to standard output, one JSON object a line, through `logEvent`. They hold what the code did and never what a person sent.
- The code runs on Node, so it may use what `libs/server` may: Node's own modules, and no Bun, Electron or DOM.
- Tests are in `test` and run with Vitest, on Node, against the built server, over real HTTP.

```sh
bun run server    # from source; set DATA_FOLDER, AUTH_ISSUER, AUTH_AUDIENCE and AUTH_KEYS first
```
