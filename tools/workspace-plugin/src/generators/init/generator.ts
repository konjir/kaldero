import { logger, readJson, updateJson, visitNotIgnoredFiles, type Tree } from '@nx/devkit';
import { join } from 'node:path';
import { namesOf } from '../../names.ts';
import { editFile, install, readFromFile, writeTemplates } from '../../workspace.ts';

export interface InitOptions {
  name: string;
  scope: string;
  appId: string;
  app?: string;
  description?: string;
}

/** What the template is called until this has run. After it, none of these may be left anywhere. */
const PLACEHOLDER = { scope: '@konjir', app: /\bstarter\b/g, word: /starter/i };

const INFO = 'libs/isomorphic/starter-core/src/app/info.ts';

/**
 * What only the template needs: this generator, the proof that the template works, and what
 * publishes its packages. Once the app is named it is an app, not a template, and publishes
 * nothing, so they are removed.
 */
const TEMPLATE_ONLY = [
  'tools/workspace-plugin/src/generators/init',
  'tools/workspace-plugin/scripts/verify-template.ts',
  'tools/workspace-plugin/scripts/pack.ts',
  'tools/workspace-plugin/scripts/verify-packages.ts',
  'tools/publish',
  'docs/releasing.md',
  '.github/workflows/verify-template.yml',
  '.github/workflows/publish.yml',
];

const literal = (value: string): string => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;

function check(options: InitOptions): void {
  const { name, scope, appId } = options;
  if (name.trim() === '' || name !== name.trim() || /[\n\r]/.test(name)) throw new Error('The name must be one line of text, with no space before or after it.');
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(scope)) throw new Error(`The scope "${scope}" must be a valid npm scope without the @: lower-case letters, digits, hyphens, dots and underscores.`);
  if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(appId)) throw new Error(`The app ID "${appId}" must be in reverse-DNS form, in lower case, such as "com.acme.fieldnotes".`);
  for (const [what, value] of Object.entries({ name, scope, 'app ID': appId, 'folder name': options.app ?? '', description: options.description ?? '' })) {
    if (PLACEHOLDER.word.test(value)) throw new Error(`The ${what} still contains the template's own name.`);
  }
}

/** Text files only: a file with a NUL byte in it is an image, a font or the like. */
function textOf(tree: Tree, path: string): string | undefined {
  const bytes = tree.read(path);
  return bytes === null || bytes.includes(0) ? undefined : bytes.toString('utf8');
}

/** The app's description as `info.ts` now has it, whether or not this run set it. */
function readFromInfo(tree: Tree): { description: string } {
  return readFromFile(tree, INFO, (source) => {
    const text = source.textOf(source.property(source.object('appInfo'), 'description'));
    return { description: text.slice(1, -1).replaceAll("\\'", "'").replaceAll('\\\\', '\\') };
  });
}

export default function init(tree: Tree, options: InitOptions): () => void {
  check(options);
  if (!readJson<{ name: string }>(tree, 'package.json').name.startsWith(`${PLACEHOLDER.scope}/`)) throw new Error('This workspace has been named already. `init` runs once, straight after cloning.');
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

  for (const path of TEMPLATE_ONLY) tree.delete(path);

  // The README told how to start an app from the template. That is done, so the app gets its own.
  tree.delete('README.md');
  const { description } = readFromInfo(tree);
  writeTemplates(tree, join(import.meta.dirname, 'files'), { name: options.name, description, scope, app });
  updateJson<{ generators: Record<string, unknown> }>(tree, 'tools/workspace-plugin/generators.json', (json) => {
    delete json.generators['init'];
    return json;
  });
  updateJson<{ scripts: Record<string, string>; repository?: unknown }>(tree, 'package.json', (json) => {
    for (const script of Object.keys(json.scripts)) if (script === 'verify-template' || script === 'verify-packages' || script === 'pack' || script.startsWith('release:')) delete json.scripts[script];
    // Where the template's packages are published from. The app has a repository of its own.
    delete json.repository;
    return json;
  });

  // The app's folders take its name: apps/<runtime>/<app>, and the app's own libraries, libs/<runtime>/<app>-<layer>.
  const renamed = (folder: string): string => (folder === 'starter' ? app : folder.startsWith('starter-') ? `${app}${folder.slice('starter'.length)}` : folder);
  const paths: string[] = [];
  visitNotIgnoredFiles(tree, '.', (path) => paths.push(path));
  const emptied = new Set<string>();
  for (const path of paths) {
    const parts = path.split('/');
    const moved = parts.map(renamed).join('/');
    if (moved === path) continue;
    tree.rename(path, moved);
    emptied.add(parts.slice(0, parts.findIndex((part) => renamed(part) !== part) + 1).join('/'));
  }
  // What git ignores stays behind in the old folders: installed packages and builds. They go too.
  for (const folder of emptied) tree.delete(folder);

  // The scope is in every import, every package.json, the lockfile, the docs and the commands in
  // them, and the app's folder name is in project names and paths. Each is one exact token
  // wherever it stands, in code or not, so it is replaced as text: first the scope, then the
  // name on its own, which by then can only be the folder name.
  const leftOver: string[] = [];
  visitNotIgnoredFiles(tree, '.', (path) => {
    const before = textOf(tree, path);
    if (before === undefined) return;
    const after = before.replaceAll(`${PLACEHOLDER.scope}/`, `${scope}/`).replaceAll(PLACEHOLDER.app, app);
    if (after !== before) tree.write(path, after);
    for (const [index, line] of after.split('\n').entries()) if (PLACEHOLDER.word.test(line)) leftOver.push(`${path}:${index + 1}: ${line.trim()}`);
  });

  if (leftOver.length === 0) logger.info(`Named "${options.name}" (${options.appId}), in apps/*/${app} and libs/*/${app}-*, with packages under ${scope}. Nothing of the template's own name is left.`);
  else logger.warn(`The template's own name is still in ${leftOver.length} ${leftOver.length === 1 ? 'place' : 'places'}. Change ${leftOver.length === 1 ? 'it' : 'them'} by hand:\n${leftOver.map((line) => `  ${line}`).join('\n')}`);

  // The packages have new names, so they are linked again under them.
  return install(tree);
}
