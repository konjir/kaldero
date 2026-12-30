import { generateFiles, OverwriteStrategy, readJson, writeJson, type Tree } from '@nx/devkit';
import { execFileSync } from 'node:child_process';
import { editSource, readSource, type Source } from './ast.ts';

/**
 * The scope of the packages every app shares: the sync engine, the ports, the adapters, the UI
 * shell and this plugin. They are written in one repository and released together. An app's own
 * repository has them as installed packages, and holds only the app's own libraries and shells.
 */
export const SHARED = '@konjir';

/** The npm scope of the app's own packages, as the root package.json has it: "@acme". */
export function scopeOf(tree: Tree): string {
  const { name } = readJson<{ name: string }>(tree, 'package.json');
  const scope = name.split('/')[0];
  if (scope === undefined || !scope.startsWith('@')) throw new Error(`The root package.json's name, "${name}", has no scope.`);
  return scope;
}

/** The apps in this workspace. Each has a core of its own, `libs/isomorphic/<app>-core`, which says what it is called. */
export function appsOf(tree: Tree): string[] {
  return tree
    .children('libs/isomorphic')
    .filter((name) => name.endsWith('-core') && tree.exists(`libs/isomorphic/${name}/src/app/info.ts`))
    .map((name) => name.slice(0, -'-core'.length));
}

/** The app a generator works on: the one named, or the only one there is. */
export function appOf(tree: Tree, named: string | undefined): string {
  const apps = appsOf(tree);
  if (named !== undefined) {
    if (!apps.includes(named)) throw new Error(`There is no app "${named}". The apps here are: ${apps.join(', ')}.`);
    return named;
  }
  const [only, ...others] = apps;
  if (only === undefined) throw new Error('This workspace has no app: no libs/isomorphic/<app>-core was found.');
  if (others.length > 0) throw new Error(`This workspace has ${apps.length} apps: ${apps.join(', ')}. Say which one with --app.`);
  return only;
}

function mustRead(tree: Tree, path: string): string {
  const text = tree.read(path, 'utf8');
  if (text === null) throw new Error(`${path} is missing. The generators add to it, so it has to be there.`);
  return text;
}

/** Changes a file that is already there, through its syntax tree. */
export function editFile(tree: Tree, path: string, change: (source: Source) => void): void {
  tree.write(path, editSource(path, mustRead(tree, path), change));
}

/** Reads from a file through its syntax tree. */
export function readFromFile<T>(tree: Tree, path: string, read: (source: Source) => T): T {
  return readSource(path, mustRead(tree, path), read);
}

/** Writes a generator's template files under the workspace root, or under `target`. A file that is already there stops the generator: nothing is ever overwritten. */
export function writeTemplates(tree: Tree, folder: string, values: Record<string, unknown>, target = '.'): void {
  generateFiles(tree, folder, target, { shared: SHARED, ...values }, { overwriteStrategy: OverwriteStrategy.ThrowIfExisting });
}

/** Whether this is the repository the shared libraries are written in, and not an app's own. */
export function hasSharedLibraries(tree: Tree): boolean {
  return tree.exists('libs/isomorphic/core/package.json');
}

interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/**
 * How a project here depends on a shared package. Where the shared libraries are written, on
 * the workspace's own. In an app's repository, on the version the app's core already uses: the
 * shared packages are released together, so one version serves for all of them.
 */
export function sharedRange(tree: Tree, app: string): string {
  const range = readJson<Manifest>(tree, `libs/isomorphic/${app}-core/package.json`).dependencies?.[`${SHARED}/core`];
  if (range === undefined) throw new Error(`libs/isomorphic/${app}-core/package.json no longer depends on ${SHARED}/core, so the version of the shared packages can't be read from it.`);
  return range;
}

const sorted = (dependencies: Record<string, string> = {}): Record<string, string> => Object.fromEntries(Object.entries(dependencies).toSorted(([a], [b]) => a.localeCompare(b)));

/** What a new library needs besides its source: a package.json, the compiler settings of its runtime folder, and a test folder if it has tests. */
export function createLibrary(
  tree: Tree,
  project: string,
  library: { name: string; description: string; tags: readonly string[]; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; test?: { types?: readonly string[]; include?: readonly string[] } },
): void {
  writeJson(tree, `${project}/package.json`, {
    name: library.name,
    version: '0.0.0',
    private: true,
    description: library.description,
    license: readJson<{ license?: string }>(tree, 'package.json').license ?? 'UNLICENSED',
    type: 'module',
    exports: { '.': './src/index.ts', './package.json': './package.json' },
    dependencies: sorted(library.dependencies),
    ...(library.devDependencies === undefined ? {} : { devDependencies: sorted(library.devDependencies) }),
    nx: { tags: library.tags },
  });
  writeJson(tree, `${project}/tsconfig.json`, { extends: '../tsconfig.json', include: ['src'] });
  if (library.test !== undefined) {
    writeJson(tree, `${project}/test/tsconfig.json`, {
      extends: '../../tsconfig.json',
      ...(library.test.types === undefined ? {} : { compilerOptions: { types: library.test.types } }),
      include: library.test.include ?? ['.'],
    });
  }
  tree.write(`${project}/src/index.ts`, `// ${library.description}\n`);
}

/** Stops the generator if a file is already there. */
export function mustBeNew(tree: Tree, path: string): void {
  if (tree.exists(path)) throw new Error(`${path} is already there. Nothing was changed.`);
}

/** What to run once the files are written: links a new project's dependencies. Nx skips it on a dry run. */
export function install(tree: Tree): () => void {
  return () => {
    execFileSync('bun', ['install'], { cwd: tree.root, stdio: 'inherit' });
  };
}
