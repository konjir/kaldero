# Releasing

Every shared library is published to npm as an `@konjir/*` package: the projects in `libs/` tagged `scope:shared`, and the plugin, `tools/workspace-plugin`. They are released together, at one version, which is written in one place: `version` in the root `package.json`. The example app's own libraries and the apps are not published.

Publishing happens in GitHub Actions (`.github/workflows/publish.yml`), through npm trusted publishing. Every package gets a provenance attestation, and no npm token is stored anywhere. The workflow runs when a `v<version>` tag is pushed. A push to `main` or to any other branch never publishes.

## What is published

A library's own `package.json` is private and points at TypeScript source, which is how the repository uses it. Nothing is published from a library's folder. `bun run pack` writes the published form of each into `dist/packages`:

- A library in `libs/isomorphic` or `libs/server` is compiled to JavaScript and type definitions, because Node runs it and Node does not run TypeScript from `node_modules`. It brings its source too, in `src`, for people and agents to read, and for the `adapter` generator to start an adapter from.
- The plugin is compiled the same way, and carries what an app gets from it besides code: the generators' templates, the lint preset of each runtime, the compiler settings, the documents in `docs/`, and the template a new app is copied from. The template is this repository without what is published: the example app's libraries and shells and the settings of each runtime folder, depending on the packages by version. The pack fails if a file of it names a folder that an app does not have.
- A library in `libs/browser` ships its source, because only an app's bundler ever reads it. A file it exports for Node, such as the UI's Vite preset, is compiled.
- Each gets a `package.json` with the shared version, the license and the repository from the root, exports that point at what was built, and the exact version of every other `@konjir` package it needs.
- Each is packed into one file. `PACKAGES` lists the files in the order to publish them, so that no package is ever published before what it needs, and `SHA256SUMS` has each file's checksum.
- The packed files are then installed in an empty project outside the repository, and every compiled entry is loaded in Node. A missing file, a wrong export or a dependency that was not declared fails here.

`bun run pack` is safe to run at any time. It publishes nothing.

## The proof that they work

```sh
bun run verify-template
```

It packs the packages, installs the packed plugin as `bunx` would, and has its command make an app in a temporary folder, on the packed files. Nothing is fetched from npm under the `@konjir` name while it runs. In that app it runs every generator and then every check: lint, typecheck, tests and build, for the app's own libraries, its six shells and everything the generators made. So the browser, desktop and editor tests run against pages built from `@konjir/ui` and `@konjir/adapters-web` as published, the command line, MCP server and HTTP server against the compiled packages, and lint and the compiler against the presets in the plugin's package. CI runs it on every pull request.

## The workflow

| Job | What it does | What it may do |
| --- | --- | --- |
| `build` | Checks that the tag is the version in `package.json` and points at a commit on `main`. Installs dependencies without running their install scripts, runs `bun run pack`, and hands the packed files to the next job. | Read the repository |
| `publish` | Checks every file against its checksum, then publishes them in order with `npm publish --provenance`. It checks out and installs nothing. | Ask npm for a short-lived publishing token. It runs in the `npm-publish` environment. |
| `verify` | Reads each package back from npm: it must be the file that was built, and it must have a provenance attestation. Then it installs them all in an empty project and runs `npm audit signatures`, which verifies every registry signature and attestation. | Nothing |

Only repository admins can create `v*` tags, the `npm-publish` environment accepts only `v*` tags, and each package trusts only this workflow in that environment. So a run from a branch, from an edited copy of the workflow or from a fork can't publish.

If `publish` fails partway, run the failed job again from the Actions tab. A version already on npm is left alone if it is the same file, and stops the job if it is not.

## Release

On an up-to-date `main`:

```sh
bun run release:minor     # or release:patch, release:major
bun run release:push
```

1. `release:minor` checks that you are on `main`, with nothing uncommitted, at the same commit as `origin/main`. It lists every commit since the last release, and every change to build, release and dependency files, and asks you to confirm, because the release publishes all of it. It then sets the next version in the root `package.json`, runs `bun run pack` so that a package that can't be built fails before anything is tagged, commits `chore(release): v<version>` and tags `v<version>`. Nothing has left your machine.
2. `release:push` pushes `main` and the tag together: if either is refused, neither is pushed. The tag starts `publish.yml`.

## Set up, once

1. **GitHub.** `bun run release:github-settings`, as a repository admin with `gh` logged in. It makes the `npm-publish` environment, which accepts only `v*` tags; lets only admins create, move or delete `v*` tags; protects `main`; allows only GitHub's own actions and the one that installs Bun, pinned to commit SHAs; makes the workflow token read-only; and turns on secret scanning and Dependabot. It is safe to run again.
2. **The first version of each package.** npm accepts trust settings only for a package that exists, so the workflow can't publish a package's first version. `bun run release:first-publish`, logged in to npm, publishes each package that npm does not have yet, from your machine. Pass `-- --dry-run` to see what it would do. These first versions have no provenance. Every later one does.
3. **Trust.** `bun run release:trust` makes each package trust `publish.yml` in `konjir/monorepo`, in the `npm-publish` environment, and sets it to refuse tokens (`mfa=publish`), so that a leaked npm token can't publish it. Every npm call needs a one-time password: the script asks for one and reuses it until npm refuses it.

New trust is "pending validation" and expires unless a publish uses it within about 48 hours, so release soon after. `npm trust list` does not show that trust has expired; the package's settings page on npmjs.com does. Expired trust makes `publish` fail with `OIDC token exchange error - package not found`. `bun run release:trust -- --renew` replaces it.

## Adding a library

A new library in `libs/` tagged `scope:shared` is published with the rest. Nothing in the workflow or the scripts lists packages by name.

- Its `package.json` needs a `description`, and its `exports` must point at `./src/<file>.ts`. What it imports at run time goes under `dependencies`: the try-out in `bun run pack` fails on one that is missing.
- Leave `private`, `version` and `repository` alone. The published `package.json` is written by `pack`.
- After it is merged: `bun run release:first-publish`, then `bun run release:trust -- @konjir/<name>`, then release.

## How this differs from the `@onivoro` packages' release

It follows the same design: one version, a release tag, trusted publishing, a build job that can't publish and a publish job that builds nothing. What is different:

- The version is in one file, so the tag is checked against one number, and no package can be at another.
- A library's own `package.json` is private. `npm publish` in a library's folder is refused, so the source can't be published by mistake.
- The files that are published are the files that were built and tried: packed once, checked against their checksums before they are uploaded, and published in dependency order.
- A `verify` job reads every package back from npm, checks it is the file that was built and that it has provenance, and has npm verify the signatures.
- CI makes an app from the packed packages on each pull request and checks it (`bun run verify-template`), so a package that can't be installed or used is found before a release.
