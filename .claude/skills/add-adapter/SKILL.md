---
name: add-adapter
description: Connect the app to something outside it (a platform API, a service, a device feature) by adding a port or implementing an existing one. Use when asked to add an adapter, a port, an integration or platform-specific code.
---

# Add an adapter

Code that touches the outside world lives in an adapter, behind a port that `core` defines. The port's contract suite says what any adapter must do.

1. Is there already a port for it? Look in `src/ports` of `@konjir/core`, and of the app's own core. If not, make one:

   ```sh
   bunx nx g @konjir/workspace-plugin:port --name=key-store
   ```

   This makes the interface, its contract suite and a memory adapter. In an app's own repository they are the app's own, in `libs/isomorphic/<app>-core`, `<app>-contracts` and `<app>-adapters-memory`. Replace the placeholder operation with the real ones in all three, in this order: interface, contract, memory adapter. Write the contract as the behavior every adapter must have, not what one platform happens to do.

2. Make the adapter. `--runtime` is `isomorphic` (web-standard APIs only), `browser` or `server` (Node, which is also Electron's main process). It decides the folder under `libs/` the package goes in:

   ```sh
   bunx nx g @konjir/workspace-plugin:adapter --port=key-store --name=keychain --runtime=server
   ```

   It starts as a copy of the memory adapter, already running the contract suite, in `libs/<runtime>/adapters-<name>` (`<app>-adapters-<name>` in an app's own repository). `docs/generators.md` lists every option of both generators.

3. Run `bun run check`. It passes as generated.

4. Replace the adapter's body with the real implementation. Read the installed type definitions of any library or platform API first. An adapter may import `core`, `sync`, `storage-sqlite` and `contracts`, and never another adapter.

5. Wire it up in each shell that should use it: `apps/*/*/src/compose.ts` (Electron: `apps/electron/kaldero/src/main/compose.ts`), beside the device it starts: `compose(deviceModules, { ...device, keyStore })`. A method asks for it by naming it in the type of its first parameter, `({ keyStore }: Pick<AppPorts, 'keyStore'>, input)`, after it is added to `AppPorts` in `libs/isomorphic/kaldero-core/src/app/ports.ts`; every shell then fails typecheck until it supplies one.

6. Run `bun run check` again. If the contract fails, fix the adapter. Never change the contract to fit one adapter, and never skip a test in it.

The generator refuses a few ports (`sql-driver`, `databases`, `clock`, `hasher`, `id-generator`) because they have no stand-alone memory version to start from. For those, copy the nearest existing adapter by hand and run its contract in a test.
