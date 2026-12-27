import { generateFiles, readJson, updateJson, writeJson, type Tree } from '@nx/devkit';
import { join } from 'node:path';
import { editSource, readSource } from '../../ast.ts';
import { namesOf } from '../../names.ts';
import { editFile, install, mustBeNew, scopeOf } from '../../workspace.ts';

export interface AdapterOptions {
  port: string;
  name: string;
  runtime?: Runtime;
}

type Runtime = 'isomorphic' | 'browser' | 'server';
interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

const MEMORY = 'libs/isomorphic/adapters-memory/src';

/** The ports this can make an adapter for: those with a contract suite and an in-memory adapter that stands on its own. */
function portsWithAStart(tree: Tree): string[] {
  return tree
    .children(MEMORY)
    .filter((file) => file.endsWith('.ts'))
    .map((file) => file.slice(0, -'.ts'.length))
    .filter((port) => tree.exists(`libs/isomorphic/core/src/ports/${port}.ts`) && tree.exists(`libs/isomorphic/contracts/src/${port}.ts`))
    .filter((port) => readSource(`${MEMORY}/${port}.ts`, tree.read(`${MEMORY}/${port}.ts`, 'utf8') ?? '', (source) => source.importedModules()).every((module) => !module.startsWith('.')));
}

/** The versions of the test tools, taken from a package that already uses them, so that the workspace keeps one version of each. */
function versionsFrom(tree: Tree, project: string, packages: readonly string[]): Record<string, string> {
  const manifest = readJson<Manifest>(tree, `${project}/package.json`);
  return Object.fromEntries(
    packages.map((name) => {
      const version = manifest.devDependencies?.[name];
      if (version === undefined) throw new Error(`${project}/package.json no longer lists ${name}, so its version can't be copied from there.`);
      return [name, version];
    }),
  );
}

/**
 * What differs between the places an adapter can run. The lint rules and the compiler settings
 * are not here: the package gets them from its runtime folder.
 */
const RUNTIMES = {
  // Tested with Bun.
  isomorphic: { testTypes: ['bun'], tools: (): Record<string, string> => ({}) },
  // Tested with Vitest, in real browsers.
  browser: { testTypes: ['node'], tools: (tree: Tree) => versionsFrom(tree, 'libs/browser/adapters-web', ['@vitest/browser-playwright', 'playwright', 'vite', 'vitest']) },
  // Tested with Vitest, on Node. The folder's settings already give the tests Node's types.
  server: { testTypes: undefined, tools: (tree: Tree) => versionsFrom(tree, 'libs/server/adapters-node', ['vite', 'vitest']) },
};

/** The adapters package of this name, in whichever runtime folder it is. */
function existingPackage(tree: Tree, name: string): string | undefined {
  return Object.keys(RUNTIMES)
    .map((runtime) => `libs/${runtime}/adapters-${name}`)
    .find((project) => tree.exists(`${project}/package.json`));
}

/** A new adapters package, in the folder of the runtime it is for. */
function createPackage(tree: Tree, project: string, scope: string, name: string, runtime: Runtime): void {
  const { testTypes, tools } = RUNTIMES[runtime];
  const bundled = runtime !== 'isomorphic';
  writeJson(tree, `${project}/package.json`, {
    name: `${scope}/adapters-${name}`,
    version: '0.0.0',
    private: true,
    description: `Adapters built on ${name}.`,
    license: readJson<{ license?: string }>(tree, 'package.json').license ?? 'UNLICENSED',
    type: 'module',
    exports: { '.': './src/index.ts', './package.json': './package.json' },
    dependencies: {},
    devDependencies: tools(tree),
    nx: { tags: ['layer:adapter', 'scope:shared'] },
  });
  writeJson(tree, `${project}/tsconfig.json`, { extends: '../tsconfig.json', include: ['src'] });
  writeJson(tree, `${project}/test/tsconfig.json`, {
    extends: '../../tsconfig.json',
    ...(testTypes === undefined ? {} : { compilerOptions: { types: testTypes } }),
    include: bundled ? ['.', '../vitest.config.ts'] : ['.'],
  });
  tree.write(`${project}/src/index.ts`, `// Adapters built on ${name}.\n`);
  if (bundled) generateFiles(tree, join(import.meta.dirname, 'files', runtime), project, {});
}

/**
 * An adapter begins as a copy of the port's in-memory adapter, which already passes the port's
 * contract suite. So the new adapter passes from its first minute, and stays honest while its
 * insides are replaced with the real thing.
 */
export default function adapter(tree: Tree, options: AdapterOptions): (() => void) | undefined {
  const port = namesOf(options.port, 'port name');
  const name = namesOf(options.name, 'adapter name');
  const scope = scopeOf(tree);
  const available = portsWithAStart(tree);
  if (!available.includes(port.kebab)) {
    throw new Error(`There is nothing to start an adapter for "${port.kebab}" from. This generator copies a port's in-memory adapter, so it works for: ${available.join(', ')}. For any other port, write the adapter by hand and run the port's contract suite against it.`);
  }

  const memoryFile = `${MEMORY}/${port.kebab}.ts`;
  const memory = tree.read(memoryFile, 'utf8') ?? '';
  const factory = `${name.camel}${port.pascal}`;
  const copy = editSource(memoryFile, memory, (source) => source.rename(`memory${port.pascal}`, factory));
  if (copy === memory) throw new Error(`${memoryFile} has no "memory${port.pascal}" to start from.`);

  const runtime = options.runtime ?? 'isomorphic';
  const existing = existingPackage(tree, name.kebab);
  const project = existing ?? `libs/${runtime}/adapters-${name.kebab}`;
  const sourceFile = `${project}/src/${port.kebab}.ts`;
  const testFile = `${project}/test/${port.kebab}.test.ts`;
  mustBeNew(tree, sourceFile);
  mustBeNew(tree, testFile);

  const isNew = existing === undefined;
  if (isNew) createPackage(tree, project, scope, name.kebab, runtime);
  const manifest = readJson<Manifest>(tree, `${project}/package.json`);
  const runner = Object.hasOwn(manifest.devDependencies ?? {}, 'vitest') ? 'vitest' : 'bun:test';

  tree.write(
    sourceFile,
    `// This began as a copy of the in-memory adapter, which passes the ${port.pascal} contract suite.\n// Replace its insides with ${name.words}, a piece at a time, and keep test/${port.kebab}.test.ts passing.\n${copy}`,
  );
  tree.write(
    testFile,
    `import { ${port.camel}Contract } from '${scope}/contracts';\nimport { describe, expect, it } from '${runner}';\nimport { ${factory} } from '../src/index.ts';\n\n${port.camel}Contract(${factory}, { describe, it, expect });\n`,
  );
  editFile(tree, `${project}/src/index.ts`, (source) => source.addStatement(`export { ${factory} } from './${port.kebab}.ts';`));

  // The copy needs the workspace packages it imports, and the test needs the contract suites.
  const needed = readSource(sourceFile, copy, (source) => source.importedModules()).filter((module) => module.startsWith(`${scope}/`));
  const missing = [...needed.filter((module) => manifest.dependencies?.[module] === undefined), ...(manifest.devDependencies?.[`${scope}/contracts`] === undefined ? [`${scope}/contracts`] : [])];
  updateJson<Manifest>(tree, `${project}/package.json`, (json) => {
    for (const module of needed) json.dependencies = { ...json.dependencies, [module]: 'workspace:*' };
    json.devDependencies = { [`${scope}/contracts`]: 'workspace:*', ...json.devDependencies };
    return json;
  });
  return isNew || missing.length > 0 ? install(tree) : undefined;
}
