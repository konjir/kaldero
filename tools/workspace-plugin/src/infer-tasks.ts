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
 * | electron.vite.config.ts    | dev, build, package        |
 *
 * Libraries are consumed as source and have no build of their own. Only apps build.
 */
export const createNodes: CreateNodes = [
  '**/{tsconfig.json,vite.config.ts,electron.vite.config.ts}',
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
      // An app that is tested as built, in real browsers, brings a playwright.config.ts.
      if (has('test')) {
        const vitest = has('vitest.config.ts');
        const playwright = has('playwright.config.ts');
        // Electron's package fetches its program the first time it is used. Test workers start
        // several copies at once, so it is fetched before they do.
        const electron = has('electron.vite.config.ts') ? 'install-electron && ' : '';
        targets['test'] = {
          command: playwright ? `${electron}playwright test` : vitest ? 'vitest run' : 'bun test',
          options: cwd,
          cache: true,
          ...(playwright ? { dependsOn: ['build'] } : {}),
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
      // An Electron app's renderer may keep a vite.config.ts beside electron.vite.config.ts; electron-vite owns the tasks then.
      if (existsSync(join(workspaceRoot, root, 'electron.vite.config.ts'))) return undefined;
      return {
        dev: { command: 'vite', options: cwd, continuous: true, cache: false },
        build: {
          command: 'vite build',
          options: cwd,
          cache: true,
          dependsOn: ['^build'],
          inputs: ['production', '^production', { externalDependencies: ['vite'] }],
          outputs: ['{projectRoot}/dist'],
        },
      };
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
