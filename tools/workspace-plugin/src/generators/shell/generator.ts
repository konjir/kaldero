import { readJson, writeJson, type Tree } from '@nx/devkit';
import { join } from 'node:path';
import { namesOf } from '../../names.ts';
import { install, mustBeNew, readFromFile, scopeOf, writeTemplates } from '../../workspace.ts';

export interface ShellOptions {
  name: string;
  runtime?: 'browser' | 'node';
}

/**
 * A shell is an app: the one kind of project that chooses adapters. This makes one whose
 * composition root lists every port the core asks for, each still unwired, so that what is
 * left to do can be read off the file. See docs/adding-a-shell.md.
 */
export default function shell(tree: Tree, options: ShellOptions): () => void {
  const name = namesOf(options.name, 'shell name');
  const runtime = options.runtime ?? 'browser';
  const scope = scopeOf(tree);
  const project = `apps/${name.kebab}`;
  mustBeNew(tree, `${project}/package.json`);

  const ports = readFromFile(tree, 'packages/core/src/app/ports.ts', (source) => source.interfaceMembers('AppPorts'));
  const node = runtime === 'node';

  writeJson(tree, `${project}/package.json`, {
    name: `${scope}/${name.kebab}`,
    version: '0.0.0',
    private: true,
    description: `The ${name.words} shell: a composition root.`,
    license: readJson<{ license?: string }>(tree, 'package.json').license ?? 'UNLICENSED',
    type: 'module',
    dependencies: { [`${scope}/core`]: 'workspace:*' },
    nx: { tags: ['layer:app', `runtime:${runtime}`] },
  });
  writeJson(tree, `${project}/.oxlintrc.json`, {
    extends: ['../../.oxlintrc.json', `../../tools/lint/${runtime}.json`],
    // The tests run on Bun, whatever the shell itself runs on.
    overrides: [{ files: ['test/**'], rules: { 'no-restricted-imports': 'off' } }],
  });
  writeJson(tree, `${project}/tsconfig.json`, { extends: '../../tsconfig.base.json', compilerOptions: node ? { lib: ['ES2023'], types: ['node'] } : { lib: ['ES2023', 'DOM', 'DOM.Iterable'] }, include: ['src'] });
  writeJson(tree, `${project}/test/tsconfig.json`, { extends: '../../../tsconfig.base.json', compilerOptions: { types: ['bun'] }, include: ['.'] });
  writeTemplates(tree, join(import.meta.dirname, 'files'), { ...name, scope, ports });
  return install(tree);
}
