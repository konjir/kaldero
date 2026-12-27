import { logger, readJson, updateJson, visitNotIgnoredFiles, type Tree } from '@nx/devkit';
import { join } from 'node:path';
import { editFile, install, readFromFile, writeTemplates } from '../../workspace.ts';

export interface InitOptions {
  name: string;
  scope: string;
  appId: string;
  description?: string;
}

/** What the template is called until this has run. After it, none of these may be left anywhere. */
const PLACEHOLDER = { scope: '@starter', word: /starter/i };

/**
 * What only the template needs: this generator, and the proof that the template works. Once
 * the app is named it is an app, not a template, so they are removed.
 */
const TEMPLATE_ONLY = ['tools/workspace-plugin/src/generators/init', 'tools/workspace-plugin/scripts/verify-template.ts', '.github/workflows/verify-template.yml'];

const literal = (value: string): string => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;

function check(options: InitOptions): void {
  const { name, scope, appId } = options;
  if (name.trim() === '' || name !== name.trim() || /[\n\r]/.test(name)) throw new Error('The name must be one line of text, with no space before or after it.');
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(scope)) throw new Error(`The scope "${scope}" must be a valid npm scope without the @: lower-case letters, digits, hyphens, dots and underscores.`);
  if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(appId)) throw new Error(`The app ID "${appId}" must be in reverse-DNS form, in lower case, such as "com.acme.fieldnotes".`);
  for (const [what, value] of Object.entries({ name, scope, 'app ID': appId, description: options.description ?? '' })) {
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
  return readFromFile(tree, 'packages/core/src/app/info.ts', (source) => {
    const text = source.textOf(source.property(source.object('appInfo'), 'description'));
    return { description: text.slice(1, -1).replaceAll("\\'", "'").replaceAll('\\\\', '\\') };
  });
}

export default function init(tree: Tree, options: InitOptions): () => void {
  check(options);
  if (!readJson<{ name: string }>(tree, 'package.json').name.startsWith(`${PLACEHOLDER.scope}/`)) throw new Error('This workspace has been named already. `init` runs once, straight after cloning.');
  const scope = `@${options.scope}`;

  // What the app is called is written in one file, which every shell reads.
  editFile(tree, 'packages/core/src/app/info.ts', (source) => {
    const info = source.object('appInfo');
    source.replace(source.property(info, 'name'), literal(options.name));
    source.replace(source.property(info, 'id'), literal(options.appId));
    if (options.description !== undefined) source.replace(source.property(info, 'description'), literal(options.description));
  });

  for (const path of TEMPLATE_ONLY) tree.delete(path);

  // The README told how to start an app from the template. That is done, so the app gets its own.
  tree.delete('README.md');
  const { description } = readFromInfo(tree);
  writeTemplates(tree, join(import.meta.dirname, 'files'), { name: options.name, description, scope });
  updateJson<{ generators: Record<string, unknown> }>(tree, 'tools/workspace-plugin/generators.json', (json) => {
    delete json.generators['init'];
    return json;
  });
  updateJson<{ scripts: Record<string, string> }>(tree, 'package.json', (json) => {
    delete json.scripts['verify-template'];
    return json;
  });

  // The scope is in every import, every package.json, the lockfile, the docs and the commands in
  // them. It is one exact token wherever it stands, in code or not, so it is replaced as text.
  const leftOver: string[] = [];
  visitNotIgnoredFiles(tree, '.', (path) => {
    const before = textOf(tree, path);
    if (before === undefined) return;
    const after = before.replaceAll(`${PLACEHOLDER.scope}/`, `${scope}/`);
    if (after !== before) tree.write(path, after);
    for (const [index, line] of after.split('\n').entries()) if (PLACEHOLDER.word.test(line)) leftOver.push(`${path}:${index + 1}: ${line.trim()}`);
  });

  if (leftOver.length === 0) logger.info(`Named "${options.name}" (${options.appId}), with packages under ${scope}. Nothing of the template's own name is left.`);
  else logger.warn(`The template's own name is still in ${leftOver.length} ${leftOver.length === 1 ? 'place' : 'places'}. Change ${leftOver.length === 1 ? 'it' : 'them'} by hand:\n${leftOver.map((line) => `  ${line}`).join('\n')}`);

  // The packages have new names, so they are linked again under them.
  return install(tree);
}
