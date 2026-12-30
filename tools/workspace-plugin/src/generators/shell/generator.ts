import { readJson, writeJson, type Tree } from '@nx/devkit';
import { join } from 'node:path';
import { namesOf } from '../../names.ts';
import { appOf, install, mustBeNew, readFromFile, scopeOf, SHARED, sharedRange, writeTemplates } from '../../workspace.ts';

export interface ShellOptions {
  name: string;
  runtime?: 'browser' | 'server';
  app?: string;
}

const DEVICE_PORTS = ['sessions', 'storageInfo'];

/**
 * A shell is one way an app is shipped, and the one kind of project that chooses adapters. This
 * makes another for an app, in a folder that carries the app's name. Its composition root
 * starts the runtime's device, and lists every other port the app's core asks for, each still
 * unwired, so that what is left to do can be read off the file. See docs/adding-a-shell.md.
 */
export default function shell(tree: Tree, options: ShellOptions): () => void {
  const name = namesOf(options.name, 'shell name');
  const runtime = options.runtime ?? 'browser';
  const scope = scopeOf(tree);
  const app = appOf(tree, options.app);
  const folder = `${app}-${name.kebab}`;
  const project = `apps/${runtime}/${folder}`;
  mustBeNew(tree, `${project}/package.json`);
  const shared = sharedRange(tree, app);

  // The device the shell starts gives the core its first two ports. The rest are the shell's to wire.
  const ports = readFromFile(tree, `libs/isomorphic/${app}-core/src/app/ports.ts`, (source) => source.interfaceMembers('AppPorts')).filter((port) => !DEVICE_PORTS.includes(port.name));

  writeJson(tree, `${project}/package.json`, {
    name: `${scope}/${folder}-${runtime}`,
    version: '0.0.0',
    private: true,
    description: `The ${name.words} shell of ${app}: a composition root.`,
    license: readJson<{ license?: string }>(tree, 'package.json').license ?? 'UNLICENSED',
    type: 'module',
    // The app's own libraries are in the workspace. The shared ones are wherever the app's core has them from.
    dependencies: Object.fromEntries(
      [
        ...[`adapters-${runtime === 'browser' ? 'web' : 'node'}`, 'adapters-standard', 'client-api', 'core', 'storage-sqlite'].map((library) => [`${SHARED}/${library}`, shared]),
        ...[`${app}-core`, `${app}-storage`].map((library) => [`${scope}/${library}`, 'workspace:*']),
      ].toSorted(([a = ''], [b = '']) => a.localeCompare(b)),
    ),
    devDependencies: { [`${SHARED}/adapters-memory`]: shared },
    nx: { tags: ['layer:app', `scope:${app}`] },
  });
  writeJson(tree, `${project}/tsconfig.json`, { extends: '../tsconfig.json', include: ['src'] });
  // The test runs on Bun and reaches the shell's own code, which is written for the shell's runtime.
  const lib = runtime === 'browser' ? { lib: ['ES2023', 'DOM', 'DOM.Iterable', 'DOM.AsyncIterable'] } : {};
  writeJson(tree, `${project}/test/tsconfig.json`, { extends: '../../../../tsconfig.base.json', compilerOptions: { ...lib, types: ['bun'] }, include: ['.'] });
  writeTemplates(tree, join(import.meta.dirname, 'files'), { ...name, folder, runtime, scope, app, ports });
  return install(tree);
}
