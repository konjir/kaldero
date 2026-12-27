import { generateFiles, OverwriteStrategy, readJson, type Tree } from '@nx/devkit';
import { execFileSync } from 'node:child_process';
import { editSource, readSource, type Source } from './ast.ts';

/** The npm scope of this workspace's packages, as the root package.json has it: "@acme". */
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

/** Writes a generator's template files under the workspace root. A file that is already there stops the generator: nothing is ever overwritten. */
export function writeTemplates(tree: Tree, folder: string, values: Record<string, unknown>): void {
  generateFiles(tree, folder, '.', values, { overwriteStrategy: OverwriteStrategy.ThrowIfExisting });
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
