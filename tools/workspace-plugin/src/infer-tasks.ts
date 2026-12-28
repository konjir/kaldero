import { createNodesFromFiles, type CreateNodes, type TargetConfiguration } from '@nx/devkit';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

/**
 * Inferred tasks: a project gets its targets from the config files it holds, so no project
 * repeats them and a generated project needs no task wiring.
 *
 * | File in the project        | Targets                    |
 * | -------------------------- | -------------------------- |
 * | tsconfig.json              | typecheck                  |
 * | test/                      | test (`bun test`)          |
 * | test/ and vitest.config.ts | test (`vitest run`)        |
 * | vite.config.ts             | dev, build                 |
 * | vite.node.config.ts        | build                      |
 * | electron.vite.config.ts    | dev, build, package        |
 *
 * `vite.node.config.ts` builds the part of an app that Node runs, as one file: a command, or an
 * editor extension. Beside a `vite.config.ts`, the page is built first and then that part.
 * A project that depends on `@vscode/vsce` is an extension, and gets `package` as well.
 *
 * Libraries are consumed as source and have no build of their own. Only apps build, and an app
 * is tested as built.
 */
export const createNodes: CreateNodes = [
  '**/{tsconfig.json,vite.config.ts,vite.node.config.ts,electron.vite.config.ts}',
  (files, options, context) =>
    createNodesFromFiles(
      (file, _options, { workspaceRoot }) => {
        const root = dirname(file);
        const manifest = join(workspaceRoot, root, 'package.json');
        if (root === '.' || !existsSync(manifest)) return {};
        const targets = targetsFor(basename(file), root, workspaceRoot, readManifest(manifest));
        return targets ? { projects: { [root]: { targets, tags: runtimeTags(root) } } } : {};
      },
      files,
      options,
      context,
    ),
];

/**
 * A project's runtime is the folder it is in: `libs/browser/ui` is `runtime:browser`. The lint
 * rules and the compiler settings come from that folder too, so the three cannot disagree.
 */
function runtimeTags(root: string): string[] {
  const [top, runtime, project, ...deeper] = root.split('/');
  return (top === 'apps' || top === 'libs') && runtime !== undefined && project !== undefined && deeper.length === 0 ? [`runtime:${runtime}`] : [];
}

type Targets = Record<string, TargetConfiguration>;

/** The files that give a project a build. */
const BUILD_CONFIGS = ['vite.config.ts', 'vite.node.config.ts', 'electron.vite.config.ts'];
interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

function readManifest(path: string): Manifest {
  return JSON.parse(readFileSync(path, 'utf8')) as Manifest;
}

function uses(manifest: Manifest, dependency: string): boolean {
  return [manifest.dependencies, manifest.devDependencies, manifest.peerDependencies].some((d) => d !== undefined && dependency in d);
}

function targetsFor(configFile: string, root: string, workspaceRoot: string, manifest: Manifest): Targets | undefined {
  const cwd = { cwd: root };
  switch (configFile) {
    case 'tsconfig.json': {
      // svelte-check type-checks .svelte files as well as .ts, so a Svelte project uses it for both.
      const svelte = uses(manifest, 'svelte');
      const has = (path: string): boolean => existsSync(join(workspaceRoot, root, path));
      // A project may split its files across tsconfigs that need different globals: tsconfig.worker.json
      // for a web worker, and test/tsconfig.json so that the test runner's types never reach the source.
      const others = readdirSync(join(workspaceRoot, root)).filter((name) => /^tsconfig\..+\.json$/.test(name)).toSorted();
      const commands = [
        svelte ? 'svelte-check --tsconfig ./tsconfig.json --fail-on-warnings --output human' : 'tsc -p tsconfig.json',
        ...others.map((name) => `tsc -p ${name}`),
        ...(has('test/tsconfig.json') ? ['tsc -p test/tsconfig.json'] : []),
      ];
      const targets: Targets = {
        typecheck: {
          command: commands.join(' && '),
          options: cwd,
          cache: true,
          inputs: ['default', '^default', { externalDependencies: svelte ? ['typescript', 'svelte-check', 'svelte'] : ['typescript'] }],
        },
      };
      // Pure packages test with Bun. A project that needs a browser or Node brings a vitest.config.ts.
      // An app that is tested in real browsers brings a playwright.config.ts.
      if (has('test')) {
        const vitest = has('vitest.config.ts');
        const playwright = has('playwright.config.ts');
        // A project that builds is tested as built.
        const builds = BUILD_CONFIGS.some(has);
        // Electron's package fetches its program the first time it is used. Test workers start
        // several copies at once, so it is fetched before they do.
        const electron = has('electron.vite.config.ts') ? 'install-electron && ' : '';
        targets['test'] = {
          command: playwright ? `${electron}playwright test` : vitest ? 'vitest run' : 'bun test',
          options: cwd,
          cache: true,
          ...(builds ? { dependsOn: ['build'] } : {}),
          inputs: [
            'default',
            '^default',
            ...(playwright ? [{ externalDependencies: ['@playwright/test'] }, { env: 'TEST_BROWSERS' }] : []),
            ...(vitest && !playwright ? [{ externalDependencies: ['vitest'] }, { env: 'TEST_BROWSERS' }] : []),
          ],
        };
      }
      return targets;
    }
    case 'vite.config.ts':
    case 'vite.node.config.ts': {
      const has = (path: string): boolean => existsSync(join(workspaceRoot, root, path));
      // An Electron app's renderer may keep a vite.config.ts beside electron.vite.config.ts; electron-vite owns the tasks then.
      if (has('electron.vite.config.ts')) return undefined;
      const page = has('vite.config.ts');
      const node = has('vite.node.config.ts');
      // With both, this runs for each file and gives the same answer.
      const builds = [...(page ? ['vite build'] : []), ...(node ? ['vite build --config vite.node.config.ts'] : [])];
      return {
        // A page alone can be served as it is edited. What Node runs has no server to do that.
        ...(node ? {} : { dev: { command: 'vite', options: cwd, continuous: true, cache: false } }),
        build: {
          command: builds.join(' && '),
          options: cwd,
          cache: true,
          dependsOn: ['^build'],
          inputs: ['production', '^production', { externalDependencies: ['vite'] }],
          outputs: ['{projectRoot}/dist'],
        },
        // The built folder is the extension, with a manifest of its own, so it is packed from there, as it stands.
        ...(uses(manifest, '@vscode/vsce')
          ? {
              package: {
                command: 'cd dist && vsce package --no-dependencies --allow-missing-repository --out ..',
                options: cwd,
                cache: true,
                dependsOn: ['build'],
                inputs: ['production', '^production', { externalDependencies: ['@vscode/vsce'] }],
                outputs: ['{projectRoot}/*.vsix'],
              },
            }
          : {}),
      };
    }
    case 'electron.vite.config.ts':
      return {
        dev: { command: 'install-electron && electron-vite dev', options: cwd, continuous: true, cache: false },
        build: {
          command: 'electron-vite build',
          options: cwd,
          cache: true,
          dependsOn: ['^build'],
          inputs: ['production', '^production', { externalDependencies: ['electron-vite', 'electron'] }],
          outputs: ['{projectRoot}/out'],
        },
        package: {
          // Electron's package fetches its program the first time it is used. Packaging copies that program, so it must be there.
          command: 'install-electron && electron-builder --config electron-builder.config.ts',
          options: cwd,
          cache: true,
          dependsOn: ['build'],
          inputs: ['production', '^production', { externalDependencies: ['electron-builder', 'electron'] }],
          outputs: ['{projectRoot}/release'],
        },
      };
    default:
      return undefined;
  }
}
