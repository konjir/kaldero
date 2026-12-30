import { updateJson, visitNotIgnoredFiles, type Tree } from '@nx/devkit';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { namesOf } from '../names.ts';
import { editFile, readFromFile, SHARED, writeTemplates } from '../workspace.ts';

export interface CreateOptions {
  /** The app's name as people see it: "Field Notes". */
  name: string;
  /** The npm scope of the app's own packages, without the @. */
  scope: string;
  /** The app's ID in reverse-DNS form: "com.acme.fieldnotes". */
  appId: string;
  /** The app's folder name. Left out, it is the last part of the app ID. */
  app?: string;
  /** One line about the app. */
  description?: string;
  /** A folder of packed packages to install the shared packages from, for a version that is not on npm. */
  packed?: string;
}

/**
 * What the example app is called in the template. An app is made by giving it a name of its
 * own, after which none of this may be left anywhere. The shared packages keep their scope:
 * only the example's own packages, and the name of the workspace, take the app's.
 */
const PLACEHOLDER = { own: new RegExp(String.raw`${SHARED}/(?=starter\b|root\b)`, 'g'), app: /\bstarter\b/g, word: /starter/i };

const INFO = 'libs/isomorphic/starter-core/src/app/info.ts';

const literal = (value: string): string => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;

/** Says what is wrong with the options, before anything is written. */
export function check(options: CreateOptions): void {
  const { name, scope, appId } = options;
  if (name.trim() === '' || name !== name.trim() || /[\n\r]/.test(name)) throw new Error('The name must be one line of text, with no space before or after it.');
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(scope)) throw new Error(`The scope "${scope}" must be a valid npm scope without the @: lower-case letters, digits, hyphens, dots and underscores.`);
  if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(appId)) throw new Error(`The app ID "${appId}" must be in reverse-DNS form, in lower case, such as "com.acme.fieldnotes".`);
  for (const [what, value] of Object.entries({ name, scope, 'app ID': appId, 'folder name': options.app ?? '', description: options.description ?? '' })) {
    if (PLACEHOLDER.word.test(value)) throw new Error(`The ${what} still contains the template's own name.`);
  }
  namesOf(options.app ?? appId.split('.').at(-1) ?? '', 'folder name');
}

/** Text files only: a file with a NUL byte in it is an image, a font or the like. */
function textOf(tree: Tree, path: string): string | undefined {
  const bytes = tree.read(path);
  return bytes === null || bytes.includes(0) ? undefined : bytes.toString('utf8');
}

/**
 * Turns a copy of the template into an app: the example app's libraries and shells, under the
 * app's name. `tree` is the copy. Gives the places, if any, where the template's own name is
 * still written, which is a fault in the template.
 */
export function create(tree: Tree, options: CreateOptions): { app: string; scope: string; leftOver: string[] } {
  check(options);
  const scope = `@${options.scope}`;
  // The app's folder under each of apps/browser, apps/electron and so on. An app ID ends in the app's name, so that is the default.
  const app = namesOf(options.app ?? options.appId.split('.').at(-1) ?? '', 'folder name').kebab;

  // What the app is called is written in one file, which every shell reads.
  editFile(tree, INFO, (source) => {
    const info = source.object('appInfo');
    source.replace(source.property(info, 'name'), literal(options.name));
    source.replace(source.property(info, 'id'), literal(options.appId));
    if (options.description !== undefined) source.replace(source.property(info, 'description'), literal(options.description));
  });
  const description = readFromFile(tree, INFO, (source) => source.textOf(source.property(source.object('appInfo'), 'description')).slice(1, -1).replaceAll("\\'", "'").replaceAll('\\\\', '\\'));
  writeTemplates(tree, join(import.meta.dirname, 'files'), { name: options.name, description, scope, app });

  // The app's folders take its name: apps/<runtime>/<app>, and the app's own libraries, libs/<runtime>/<app>-<layer>.
  const renamed = (folder: string): string => (folder === 'starter' ? app : folder.startsWith('starter-') ? `${app}${folder.slice('starter'.length)}` : folder);
  const paths: string[] = [];
  visitNotIgnoredFiles(tree, '.', (path) => paths.push(path));
  for (const path of paths) {
    const moved = path.split('/').map(renamed).join('/');
    if (moved !== path) tree.rename(path, moved);
  }

  // The scope is in every import and every package.json, and the app's folder name is in
  // project names and paths. Each is one exact token wherever it stands, in code or not, so it
  // is replaced as text: first the scope of the app's own packages, then the name on its own,
  // which by then can only be the folder name.
  const leftOver: string[] = [];
  visitNotIgnoredFiles(tree, '.', (path) => {
    const before = textOf(tree, path);
    if (before === undefined) return;
    const after = before.replaceAll(PLACEHOLDER.own, `${scope}/`).replaceAll(PLACEHOLDER.app, app);
    if (after !== before) tree.write(path, after);
    for (const [index, line] of after.split('\n').entries()) if (PLACEHOLDER.word.test(line)) leftOver.push(`${path}:${index + 1}: ${line.trim()}`);
  });

  if (options.packed !== undefined) installFromPacked(tree, resolve(options.packed));
  return { app, scope, leftOver };
}

/**
 * Has the app install the shared packages from packed files, as `bun run pack` makes them, and
 * not from npm. It is for a version that has not been published. Take the two settings out again
 * once it has been.
 */
function installFromPacked(tree: Tree, folder: string): void {
  const packed = Object.fromEntries(
    readFileSync(join(folder, 'PACKAGES'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split('\t'))
      .map(([name = '', , file = '']) => [name, `file:${join(folder, file)}`]),
  );
  // Each packed package asks for the others by version. This gives it their packed files.
  updateJson<{ overrides?: Record<string, string> }>(tree, 'package.json', (json) => ({ ...json, overrides: { ...json.overrides, ...packed } }));
  // If the installer looked on npm for one of them, it would find another version or none: so it can't look.
  tree.write('bunfig.toml', `${tree.read('bunfig.toml', 'utf8') ?? ''}\n[install.scopes]\n${SHARED.slice(1)} = "http://127.0.0.1:9/"\n`);
}
