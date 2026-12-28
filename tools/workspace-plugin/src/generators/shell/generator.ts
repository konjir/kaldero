import { readJson, writeJson, type Tree } from '@nx/devkit';
import { join } from 'node:path';
import { namesOf } from '../../names.ts';
import { appOf, install, mustBeNew, readFromFile, scopeOf, writeTemplates } from '../../workspace.ts';

export interface ShellOptions {
  name: string;
  runtime?: 'browser' | 'server';
  app?: string;
}

/**
 * A runtime folder under apps/ holds the lint rules and compiler settings of every shell in it.
 * The template has no server shell, so the first one brings the folder's settings with it.
 */
function ensureRuntimeFolder(tree: Tree, runtime: string): void {
  const folder = `apps/${runtime}`;
  if (tree.exists(`${folder}/tsconfig.json`)) return;
  writeJson(tree, `${folder}/tsconfig.json`, { extends: `../../libs/${runtime}/tsconfig.json` });
  writeJson(tree, `${folder}/.oxlintrc.json`, {
    extends: ['../../.oxlintrc.json', `../../tools/lint/${runtime}.json`],
    // The tests run on Bun, whatever the shell itself runs on.
    overrides: [{ files: ['**/test/**'], rules: { 'no-restricted-imports': 'off' } }],
  });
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

  // The device the shell starts gives the core its first two ports. The rest are the shell's to wire.
  const ports = readFromFile(tree, `libs/isomorphic/${app}-core/src/app/ports.ts`, (source) => source.interfaceMembers('AppPorts')).filter((port) => !DEVICE_PORTS.includes(port.name));

  writeJson(tree, `${project}/package.json`, {
    name: `${scope}/${folder}-${runtime}`,
    version: '0.0.0',
    private: true,
    description: `The ${name.words} shell of ${app}: a composition root.`,
    license: readJson<{ license?: string }>(tree, 'package.json').license ?? 'UNLICENSED',
    type: 'module',
    dependencies: Object.fromEntries(
      [`adapters-${runtime === 'browser' ? 'web' : 'node'}`, 'adapters-standard', 'core', `${app}-core`, `${app}-storage`, 'storage-sqlite'].toSorted().map((library) => [`${scope}/${library}`, 'workspace:*']),
    ),
    devDependencies: { [`${scope}/adapters-memory`]: 'workspace:*' },
    nx: { tags: ['layer:app', `scope:${app}`] },
  });
  ensureRuntimeFolder(tree, runtime);
  writeJson(tree, `${project}/tsconfig.json`, { extends: '../tsconfig.json', include: ['src'] });
  // The test runs on Bun and reaches the shell's own code, which is written for the shell's runtime.
  const lib = runtime === 'browser' ? { lib: ['ES2023', 'DOM', 'DOM.Iterable', 'DOM.AsyncIterable'] } : {};
  writeJson(tree, `${project}/test/tsconfig.json`, { extends: '../../../../tsconfig.base.json', compilerOptions: { ...lib, types: ['bun'] }, include: ['.'] });
  writeTemplates(tree, join(import.meta.dirname, 'files'), { ...name, folder, runtime, scope, app, ports });
  return install(tree);
}
