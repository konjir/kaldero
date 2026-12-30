import { generateFiles, readJson, updateJson, type Tree } from '@nx/devkit';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { editSource, readSource } from '../../ast.ts';
import { namesOf } from '../../names.ts';
import { appOf, createLibrary, editFile, hasSharedLibraries, install, mustBeNew, scopeOf, SHARED, sharedRange } from '../../workspace.ts';
import { portHome } from '../port/generator.ts';

export interface AdapterOptions {
  port: string;
  name: string;
  runtime?: Runtime;
  app?: string;
}

type Runtime = 'isomorphic' | 'browser' | 'server';
interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** The file a port has in each of the three libraries it is written in. */
const FILE = { core: (port: string) => `src/ports/${port}.ts`, contracts: (port: string) => `src/${port}.ts`, memory: (port: string) => `src/${port}.ts` };

/** Somewhere ports are written: three libraries, in the workspace or installed. */
interface PortSource {
  /** The package the contract suites are imported from. */
  readonly contractsPackage: string;
  /** A port's file in one of the three libraries, if it has one. */
  read(library: keyof typeof FILE, port: string): string | undefined;
  /** The ports that have an in-memory adapter. */
  inMemory(): string[];
}

const withoutExtension = (files: readonly string[]): string[] => files.filter((file) => file.endsWith('.ts')).map((file) => file.slice(0, -'.ts'.length));

function inWorkspace(tree: Tree, home: { core: string; contracts: string; memory: string; contractsPackage: string }): PortSource {
  return {
    contractsPackage: home.contractsPackage,
    read: (library, port) => tree.read(`${home[library]}/${FILE[library](port)}`, 'utf8') ?? undefined,
    inMemory: () => (tree.exists(`${home.memory}/src`) ? withoutExtension(tree.children(`${home.memory}/src`)) : []),
  };
}

/**
 * The shared packages as an app's repository has them: installed. Each brings its source as
 * well as what was compiled from it, and an adapter is started from the source.
 */
function installed(tree: Tree, app: string): PortSource | undefined {
  const folderOf = (library: string, from: string): string | undefined => {
    try {
      return dirname(createRequire(join(tree.root, from, 'package.json')).resolve(`${SHARED}/${library}/package.json`));
    } catch {
      return undefined;
    }
  };
  const home = { core: folderOf('core', `libs/isomorphic/${app}-core`), contracts: folderOf('contracts', '.'), memory: folderOf('adapters-memory', '.') };
  const { memory } = home;
  if (memory === undefined) return undefined;
  return {
    contractsPackage: `${SHARED}/contracts`,
    read: (library, port) => {
      const file = join(home[library] ?? '', FILE[library](port));
      return home[library] !== undefined && existsSync(file) ? readFileSync(file, 'utf8') : undefined;
    },
    inMemory: () => withoutExtension(readdirSync(join(memory, 'src'))),
  };
}

/** `@scope/name` from what an import names, which may be a file inside the package. */
const packageOf = (module: string): string => module.split('/').slice(0, 2).join('/');

/** The ports a source can start an adapter for: those with a contract suite and an in-memory adapter that stands on its own. */
function portsWithAStart(source: PortSource): string[] {
  return source
    .inMemory()
    .filter((port) => source.read('core', port) !== undefined && source.read('contracts', port) !== undefined)
    .filter((port) => readSource(`${port}.ts`, source.read('memory', port) ?? '', (file) => file.importedModules()).every((module) => !module.startsWith('.')));
}

/**
 * The versions of the test tools. They are taken from a library that already uses them, so that
 * the workspace keeps one version of each. An app's repository has no such library to begin
 * with: there they are the versions this plugin was released with.
 */
function versionsOf(tree: Tree, project: string, packages: readonly string[]): Record<string, string> {
  const from = tree.exists(`${project}/package.json`) ? `${project}/package.json` : join(import.meta.dirname, '../../../versions.json');
  const versions = tree.exists(`${project}/package.json`) ? (readJson<Manifest>(tree, from).devDependencies ?? {}) : (JSON.parse(readFileSync(from, 'utf8')) as Record<string, string>);
  return Object.fromEntries(
    packages.map((name) => {
      const version = versions[name];
      if (version === undefined) throw new Error(`${from} no longer lists ${name}, so its version can't be copied from there.`);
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
  isomorphic: { test: { types: ['bun'] }, tools: (): Record<string, string> => ({}) },
  // Tested with Vitest, in real browsers.
  browser: { test: { types: ['node'], include: ['.', '../vitest.config.ts'] }, tools: (tree: Tree) => versionsOf(tree, 'libs/browser/adapters-web', ['@vitest/browser-playwright', 'playwright', 'vite', 'vitest']) },
  // Tested with Vitest, on Node. The folder's settings already give the tests Node's types.
  server: { test: { include: ['.', '../vitest.config.ts'] }, tools: (tree: Tree) => versionsOf(tree, 'libs/server/adapters-node', ['vite', 'vitest']) },
};

/**
 * An adapter begins as a copy of the port's in-memory adapter, which already passes the port's
 * contract suite. So the new adapter passes from its first minute, and stays honest while its
 * insides are replaced with the real thing.
 */
export default function adapter(tree: Tree, options: AdapterOptions): (() => void) | undefined {
  const port = namesOf(options.port, 'port name');
  const name = namesOf(options.name, 'adapter name');
  const scope = scopeOf(tree);
  const app = appOf(tree, options.app);
  // Where the shared libraries are written, the adapter is every app's. In an app's repository it is the app's own, and carries its name.
  const own = hasSharedLibraries(tree) ? undefined : app;
  const sources = [inWorkspace(tree, portHome(tree, app)), ...(own === undefined ? [] : [installed(tree, app)])].filter((source) => source !== undefined);
  const source = sources.find((each) => portsWithAStart(each).includes(port.kebab));
  const memory = source?.read('memory', port.kebab);
  if (source === undefined || memory === undefined) {
    throw new Error(
      `There is nothing to start an adapter for "${port.kebab}" from. This generator copies a port's in-memory adapter, so it works for: ${sources.flatMap(portsWithAStart).join(', ')}. For any other port, write the adapter by hand and run the port's contract suite against it.`,
    );
  }

  const factory = `${name.camel}${port.pascal}`;
  const copy = editSource(`${port.kebab}.ts`, memory, (file) => file.rename(`memory${port.pascal}`, factory));
  if (copy === memory) throw new Error(`The in-memory adapter of "${port.kebab}" has no "memory${port.pascal}" to start from.`);

  const runtime = options.runtime ?? 'isomorphic';
  const folder = `${own === undefined ? '' : `${own}-`}adapters-${name.kebab}`;
  // The adapters package of this name, in whichever runtime folder it is.
  const existing = Object.keys(RUNTIMES)
    .map((each) => `libs/${each}/${folder}`)
    .find((project) => tree.exists(`${project}/package.json`));
  const project = existing ?? `libs/${runtime}/${folder}`;
  const sourceFile = `${project}/src/${port.kebab}.ts`;
  const testFile = `${project}/test/${port.kebab}.test.ts`;
  mustBeNew(tree, sourceFile);
  mustBeNew(tree, testFile);

  const isNew = existing === undefined;
  if (isNew) {
    // A new adapters package, in the folder of the runtime it is for.
    createLibrary(tree, project, {
      name: `${own === undefined ? SHARED : scope}/${folder}`,
      description: `Adapters built on ${name.words}.`,
      tags: ['layer:adapter', `scope:${own ?? 'shared'}`],
      devDependencies: RUNTIMES[runtime].tools(tree),
      test: RUNTIMES[runtime].test,
    });
    if (runtime !== 'isomorphic') generateFiles(tree, join(import.meta.dirname, 'files', runtime), project, {});
  }
  const manifest = readJson<Manifest>(tree, `${project}/package.json`);
  const runner = Object.hasOwn(manifest.devDependencies ?? {}, 'vitest') ? 'vitest' : 'bun:test';

  tree.write(
    sourceFile,
    `// This began as a copy of the in-memory adapter, which passes the ${port.pascal} contract suite.\n// Replace its insides with ${name.words}, a piece at a time, and keep test/${port.kebab}.test.ts passing.\n${copy}`,
  );
  tree.write(
    testFile,
    `import { ${port.camel}Contract } from '${source.contractsPackage}';\nimport { describe, expect, it } from '${runner}';\nimport { ${factory} } from '../src/index.ts';\n\n${port.camel}Contract(${factory}, { describe, it, expect });\n`,
  );
  editFile(tree, `${project}/src/index.ts`, (file) => file.addStatement(`export { ${factory} } from './${port.kebab}.ts';`));

  // The copy needs the packages it imports, and the test needs the contract suites. The app's own are in the workspace; the shared ones are wherever the app's core has them from.
  const range = (module: string): string => (own !== undefined && module.startsWith(`${scope}/${own}-`) ? 'workspace:*' : sharedRange(tree, app));
  const needed = [...new Set(readSource(sourceFile, copy, (file) => file.importedModules()).filter((module) => module.startsWith(`${SHARED}/`) || module.startsWith(`${scope}/`)).map(packageOf))];
  const missing = [...needed.filter((module) => manifest.dependencies?.[module] === undefined), ...(manifest.devDependencies?.[source.contractsPackage] === undefined ? [source.contractsPackage] : [])];
  updateJson<Manifest>(tree, `${project}/package.json`, (json) => {
    for (const module of needed) json.dependencies = { ...json.dependencies, [module]: range(module) };
    json.devDependencies = { [source.contractsPackage]: range(source.contractsPackage), ...json.devDependencies };
    return json;
  });
  return isNew || missing.length > 0 ? install(tree) : undefined;
}
