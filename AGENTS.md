# Instructions for coding agents

A local-first app: it works offline, each device keeps its own SQLite database, and devices sync through plain files. `docs/architecture.md` gives the reasons; this page gives the rules.

## Before you say you are done

```sh
bun run check   # lint, typecheck, tests and build for every project your change affects
```

It must pass. Three things are never a way to make it pass:

- **Never weaken a lint rule**, add a disable comment, or loosen a `tsconfig` to get past a check.
- **Never weaken, skip or delete a contract test.** If an adapter fails its contract, the adapter is wrong.
- **Never edit a migration or an upcaster that has shipped.** Add a new one.

## Rules

- **Use a generator whenever one fits** (table below). They wire up everything by hand-written rules you would otherwise have to rediscover. Add `--dry-run` to see what one will do.
- **Read a library's installed type definitions before using it** (`node_modules/<package>/…/*.d.ts`). Don't write its API from memory: the versions here are recent and exact.
- TypeScript is strict and runs as written: no `any`, no enums, no parameter properties, and imports carry their `.ts` extension.
- Prefer less code. Don't add an option, a layer or a dependency until something needs it.

## Where code belongs

Dependencies point one way. Lint enforces this from each project's tags, so an import that breaks it fails `check`.

| Project | Holds | May import |
| --- | --- | --- |
| `packages/sync` | The sync engine. No entity names, no provider names. | nothing |
| `packages/core` | Entities, use cases (`src/features`, `src/app/api.ts`) and port interfaces (`src/ports`). No I/O. | sync |
| `packages/contracts` | One behavior suite per port | core, sync, storage |
| `packages/storage-sqlite` | Migrations, change log, tables, over the `SqlDriver` port | core, sync |
| `packages/adapters-*` | Implementations of ports for one runtime | core, sync, storage, contracts; never another adapter |
| `packages/client-api` | What the UI may call, and the checks on each call | core |
| `packages/ui` | Screens and components. Reaches data only through `client-api`. | client-api, core |
| `apps/*` | Composition roots: the only place that chooses adapters | anything |

`core`, `sync`, `contracts`, `client-api` and `storage-sqlite` are pure: no Node, Bun, Electron or browser APIs. `ui` is browser-only. If code needs something from the outside world, it asks for a port.

## Generators

Run as `bunx nx g @starter/workspace-plugin:<name> [options]`.

| When you need | Generator | Example options |
| --- | --- | --- |
| A new kind of record, with its screen | `feature` | `--name=note --fields=title:string,pinned:boolean` |
| To change the fields of a record that has shipped | `migration` | `--entity=note --name=add-color` |
| Something from the outside world (keychain, share sheet, network) | `port` | `--name=key-store` |
| A port implemented for a runtime | `adapter` | `--port=key-store --name=keychain --runtime=node` |
| Another app shell | `shell` | `--name=kiosk --runtime=browser` |

Each generator's output passes `check` as it stands, so run `check` before you edit it and again after.

## Other commands

```sh
bun run dev              # the web app, with reload
bun run dev:desktop      # the Electron app, with reload
bun run package:desktop  # an unsigned desktop package for this OS
bun run check:all        # every check for every project, not only the affected ones
bunx nx test @starter/core   # one task for one project
```

Browser tests need `bunx playwright install` once, run in `apps/web`.

## Skills

`.claude/skills` has step-by-step skills for the three commonest jobs: `add-feature`, `add-adapter` and `change-schema`.
