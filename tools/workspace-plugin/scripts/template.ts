// Makes the template a new app is copied from, for the published plugin to carry. It is this
// repository without what is published: the example app's libraries and shells, and the
// settings of each runtime folder, depending on the shared packages by version. The plugin's
// `create-app` command copies it and gives it a name.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

interface Manifest {
  version?: string;
  repository?: unknown;
  workspaces?: string[];
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** What only this repository has a use for: what proves and publishes the packages, and its own history. */
const NOT_AN_APPS = [/^tools\//, /^docs\//, /^bun\.lock$/, /^README\.md$/, /^CHANGELOG\.md$/, /^initial-prompt\.md$/, /^\.github\/workflows\/(publish|verify-template)\.yml$/];
const ONLY_HERE = (script: string): boolean => script === 'verify-template' || script === 'pack' || script.startsWith('release:');

const sorted = (record: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(record).toSorted(([a], [b]) => a.localeCompare(b)));

/** The lint settings of the workspace, without what they say about the tools folder: an app has none. */
function withoutTools(text: string): string {
  const settings = JSON.parse(text) as { ignorePatterns: string[]; rules: Record<string, [string, { depConstraints: { sourceTag: string }[] }]>; overrides: { files: string[] }[] };
  settings.ignorePatterns = settings.ignorePatterns.filter((pattern) => pattern !== '**/files/**');
  const boundaries = settings.rules['@nx/enforce-module-boundaries']?.[1];
  if (boundaries !== undefined) boundaries.depConstraints = boundaries.depConstraints.filter(({ sourceTag }) => sourceTag !== 'layer:tools');
  for (const override of settings.overrides) override.files = override.files.filter((pattern) => !pattern.startsWith('tools/'));
  return `${JSON.stringify(settings, undefined, 2)}\n`;
}

/**
 * Writes the template into `target`. `published` is every package that is published, the
 * plugin among them, with the folder it is written in here. Gives the files it wrote.
 */
export function writeTemplate(root: string, target: string, version: string, published: readonly { name: string; folder: string }[]): string[] {
  const plugin = published.find(({ name }) => name.endsWith('/workspace-plugin'))?.name ?? '';
  const ui = published.find(({ name }) => name.endsWith('/ui'))?.name ?? '';
  const docs = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'docs'], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter((path) => path !== '' && existsSync(join(root, path)))
    .filter((path) => !NOT_AN_APPS.some((pattern) => pattern.test(path)) && !published.some(({ folder }) => path.startsWith(`${folder}/`)));

  const write = (path: string, content: string | Buffer): void => {
    mkdirSync(dirname(join(target, path)), { recursive: true });
    writeFileSync(join(target, path), content);
  };
  const names = new Set(published.map(({ name }) => name));
  /** A project that depended on a library of this workspace depends on the package it is published as. */
  const onPackages = (manifest: Manifest): Manifest => {
    for (const needs of [manifest.dependencies, manifest.devDependencies]) {
      for (const name of Object.keys(needs ?? {})) if (needs !== undefined && names.has(name)) needs[name] = version;
    }
    return manifest;
  };

  for (const path of files) {
    const bytes = readFileSync(join(root, path));
    const name = path.split('/').at(-1) ?? '';
    if (bytes.includes(0)) {
      cpSync(join(root, path), join(target, path));
      continue;
    }
    // The documents are in the plugin's package, so that they are the ones for the version the app uses.
    let text = bytes.toString('utf8').replaceAll(/\bdocs\/([a-z-]+\.md)/g, (whole, file: string) => (docs.includes(`docs/${file}`) ? `node_modules/${plugin}/docs/${file}` : whole));
    if (path === 'package.json') {
      const manifest = onPackages(JSON.parse(text) as Manifest);
      manifest.version = '0.0.0';
      delete manifest.repository;
      manifest.workspaces = (manifest.workspaces ?? []).filter((folder) => !folder.startsWith('tools'));
      manifest.scripts = Object.fromEntries(Object.entries(manifest.scripts ?? {}).filter(([script]) => !ONLY_HERE(script)));
      // The adapter generator starts an adapter from the in-memory one, and tests it with the port's contract suite.
      manifest.devDependencies = sorted({ ...manifest.devDependencies, ...Object.fromEntries(['adapters-memory', 'contracts'].map((library) => [plugin.replace('workspace-plugin', library), version])) });
      text = `${JSON.stringify(manifest, undefined, 2)}\n`;
    } else if (name === 'package.json') text = `${JSON.stringify(onPackages(JSON.parse(text) as Manifest), undefined, 2)}\n`;
    else if (path === 'nx.json') text = text.replace(/"\.\/tools\/workspace-plugin\/[^"]+"/, `"${plugin}"`);
    // The compiler settings and the lint rules of each runtime come from the plugin's package, so that every app has the same.
    else if (path === 'tsconfig.base.json') text = `${JSON.stringify({ extends: `${plugin}/tsconfig.base.json` }, undefined, 2)}\n`;
    else if (path === '.oxlintrc.json') text = withoutTools(text);
    else if (name === '.oxlintrc.json') text = text.replaceAll('/tools/lint/', `/node_modules/${plugin}/lint/`);
    // The components of the UI package import each other through an alias, which each project that shows them points at the package.
    else if (/^tsconfig.*\.json$/.test(name)) text = text.replaceAll(/"(?:\.\.\/)+(?:libs\/browser\/)?ui\/src\/lib/g, `"./node_modules/${ui}/src/lib`);
    // npm leaves a .gitignore out of a package, so it goes under another name, and `create-app` gives it its own back.
    write(path === '.gitignore' ? 'gitignore' : path, text);
  }

  // Nothing an app gets may name a place that is only in this repository.
  const here = [...published.map(({ folder }) => String.raw`${folder}(?![\w-])`), 'tools/'];
  const pointing = files.filter((path) => {
    const bytes = readFileSync(join(target, path === '.gitignore' ? 'gitignore' : path));
    return !bytes.includes(0) && here.some((folder) => new RegExp(String.raw`(^|[^\w/.-])(\.\.?/)*${folder}`, 'm').test(bytes.toString('utf8')));
  });
  if (pointing.length > 0) throw new Error(`These files of the template name a folder that an app does not have (a published library's, or tools/). Name the package instead:\n${pointing.map((path) => `  ${path}`).join('\n')}`);
  return files.map((path) => (path === '.gitignore' ? 'gitignore' : path));
}
