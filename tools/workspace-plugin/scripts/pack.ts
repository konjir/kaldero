// Makes what npm gets: one packed file for every shared library, all at the version in the
// root package.json, with their checksums. Nothing is published from a library's own folder,
// whose package.json stays private and points at TypeScript source. This script writes the
// published form of each, and the release workflow publishes exactly the files it makes.
//
//   bun run pack              build, pack and try every package, into dist/packages
//   bun run pack --no-try     the same, without installing the packed files to try them
//   bun run pack --names      only print the names of the packages, in the order they are published
//
// A library in libs/isomorphic or libs/server is compiled to JavaScript and type definitions,
// because Node runs it. A library in libs/browser ships its source, because only an app's
// bundler ever reads it; a file it exports for Node, such as a Vite preset, is compiled.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../../..');
const out = join(root, 'dist/packages');

interface Manifest {
  readonly name: string;
  readonly version?: string;
  readonly description?: string;
  readonly license?: string;
  readonly exports?: Readonly<Record<string, string>>;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly engines?: { readonly node?: string };
  readonly repository?: { readonly type: string; readonly url: string };
  readonly nx?: { readonly tags?: readonly string[] };
}

interface Library {
  readonly name: string;
  /** `libs/isomorphic/core` */
  readonly folder: string;
  readonly runtime: string;
  readonly manifest: Manifest;
  /** The names of the other libraries here that it needs. */
  readonly needs: readonly string[];
}

const readManifest = (folder: string): Manifest => JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')) as Manifest;
const fail = (message: string): never => {
  throw new Error(message);
};

const rootManifest = readManifest('.');
const version = rootManifest.version ?? fail('The root package.json has no version.');
const repository = rootManifest.repository ?? fail('The root package.json has no repository. npm refuses provenance without one.');

/** Every shared library, each after the ones it needs, so that none is ever published before what it depends on. */
function libraries(): Library[] {
  const found = readdirSync(join(root, 'libs')).flatMap((runtime) =>
    readdirSync(join(root, 'libs', runtime), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(root, 'libs', runtime, entry.name, 'package.json')))
      .map((entry) => ({ runtime, folder: `libs/${runtime}/${entry.name}`, manifest: readManifest(`libs/${runtime}/${entry.name}`) })),
  );
  const shared = found.filter(({ manifest }) => manifest.nx?.tags?.includes('scope:shared') === true);
  const names = new Set(shared.map(({ manifest }) => manifest.name));
  const waiting = shared.map((each) => ({ ...each, name: each.manifest.name, needs: Object.keys(each.manifest.dependencies ?? {}).filter((name) => names.has(name)) })).toSorted((a, b) => a.name.localeCompare(b.name));
  const ordered: Library[] = [];
  while (waiting.length > 0) {
    const next = waiting.findIndex((each) => each.needs.every((name) => ordered.some((done) => done.name === name)));
    if (next === -1) fail(`These libraries need each other in a circle: ${waiting.map((each) => each.name).join(', ')}.`);
    ordered.push(...waiting.splice(next, 1));
  }
  return ordered;
}

const run = (command: string, args: readonly string[], cwd: string): string => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], shell: process.platform === 'win32' });

/**
 * Compiles TypeScript to JavaScript and type definitions. The libraries it needs are read from
 * their own compiled type definitions, so that only this library's files are written.
 */
function compile(library: Library, all: readonly Library[], settings: { extends: string; include: readonly string[]; rootDir: string; outDir: string }): void {
  const paths = Object.fromEntries(library.needs.map((name) => [name, [join(root, all.find((each) => each.name === name)?.folder ?? '', 'dist/index.d.ts')]]));
  // Written beside the library's own settings, so that the types those name are found as they are for them.
  const settingsFile = join(root, library.folder, 'tsconfig.pack.json');
  try {
    const { extends: base, include, ...compilerOptions } = settings;
    writeFileSync(settingsFile, JSON.stringify({ extends: base, compilerOptions: { noEmit: false, declaration: true, rewriteRelativeImportExtensions: true, paths, ...compilerOptions }, include }));
    execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', settingsFile], { cwd: join(root, library.folder), stdio: 'inherit', shell: process.platform === 'win32' });
  } finally {
    rmSync(settingsFile, { force: true });
  }
}

const filesIn = (folder: string): string[] => readdirSync(folder, { recursive: true, withFileTypes: true }).flatMap((entry) => (entry.isFile() ? [join(entry.parentPath, entry.name)] : []));

const IMPORTS_TYPESCRIPT = /((?:from|import)\s*\(?\s*['"]\.{1,2}\/[^'"]+)(?<!\.d)\.ts(['"])/g;

/**
 * The compiler turns `./file.ts` into `./file.js` in the JavaScript it writes, and leaves the
 * type definitions as they were. This does the same there. Then nothing compiled may still
 * ask for a TypeScript file: whatever reads it could not find one.
 */
function pointAtJavaScript(folder: string): void {
  for (const file of filesIn(folder)) {
    if (file.endsWith('.d.ts')) writeFileSync(file, readFileSync(file, 'utf8').replaceAll(IMPORTS_TYPESCRIPT, '$1.js$2'));
    if (/\.(js|d\.ts)$/.test(file) && readFileSync(file, 'utf8').search(IMPORTS_TYPESCRIPT) !== -1) fail(`${file} still imports a .ts file.`);
  }
}

type Target = string | Readonly<Record<string, string>>;

/** Builds one library into `dist/packages/<name>`, as npm will have it, and returns its exports. */
function stage(library: Library, all: readonly Library[]): { folder: string; exports: Record<string, Target> } {
  const { name, folder, runtime, manifest } = library;
  const source = join(root, folder);
  const staged = join(out, name.split('/').at(-1) ?? name);
  mkdirSync(staged, { recursive: true });
  const compiled = runtime !== 'browser';
  const exports: Record<string, Target> = {};
  if (compiled) {
    rmSync(join(source, 'dist'), { recursive: true, force: true });
    compile(library, all, { extends: join(source, 'tsconfig.json'), include: [join(source, 'src')], rootDir: join(source, 'src'), outDir: join(source, 'dist') });
    pointAtJavaScript(join(source, 'dist'));
    cpSync(join(source, 'dist'), join(staged, 'dist'), { recursive: true });
  } else {
    cpSync(join(source, 'src'), join(staged, 'src'), { recursive: true });
  }
  const hasSvelte = !compiled && filesIn(join(staged, 'src')).some((path) => path.endsWith('.svelte'));
  for (const [entry, target] of Object.entries(manifest.exports ?? fail(`${name} has no exports.`))) {
    const inSource = /^\.\/src\/(.+)\.ts$/.exec(target)?.[1];
    const besideSource = /^\.\/([^/]+)\.ts$/.exec(target)?.[1];
    if (target === './package.json') exports[entry] = target;
    else if (compiled && inSource !== undefined) exports[entry] = { types: `./dist/${inSource}.d.ts`, default: `./dist/${inSource}.js` };
    // Source for a bundler. The `svelte` condition tells Svelte's tools that the package holds components.
    else if (!compiled && target.startsWith('./src/')) exports[entry] = hasSvelte && target.endsWith('.ts') ? { types: target, svelte: target, default: target } : target;
    else if (!compiled && besideSource !== undefined) {
      // A file for Node, beside the source: it is compiled to where it was, so that what it says of the files around it stays true.
      compile(library, all, { extends: join(source, 'tsconfig.tools.json'), include: [join(source, `${besideSource}.ts`)], rootDir: source, outDir: staged });
      exports[entry] = { types: `./${besideSource}.d.ts`, default: `./${besideSource}.js` };
    } else fail(`${name} exports ${target}, and this script does not know how to publish that.`);
  }
  const targets = Object.values(exports).flatMap((target) => (typeof target === 'string' ? [target] : Object.values(target)));
  for (const target of targets) if (target !== './package.json' && !existsSync(join(staged, target))) fail(`${name} exports ${target}, which was not built.`);

  const published = {
    name,
    version,
    description: manifest.description ?? fail(`${name} has no description.`),
    license: rootManifest.license,
    type: 'module',
    repository: { ...repository, directory: folder },
    ...(runtime === 'server' && rootManifest.engines?.node !== undefined ? { engines: { node: rootManifest.engines.node } } : {}),
    exports,
    files: [...new Set(targets.filter((target) => target !== './package.json').map((target) => (target.split('/').length > 2 ? target.split('/')[1] : [target.slice(2), target.slice(2).replace(/\.js$/, '.d.ts')])).flat())].toSorted(),
    // The libraries here are released together, so each needs exactly the others of its own version.
    dependencies: Object.fromEntries(Object.entries(manifest.dependencies ?? {}).map(([dependency, range]) => [dependency, library.needs.includes(dependency) ? version : range])),
    ...(manifest.peerDependencies === undefined ? {} : { peerDependencies: manifest.peerDependencies }),
    publishConfig: { access: 'public' },
  };
  if (Object.values(published.dependencies).some((range) => range.startsWith('workspace:'))) fail(`${name} depends on a package of this repository that is not published.`);
  writeFileSync(join(staged, 'package.json'), `${JSON.stringify(published, undefined, 2)}\n`);
  cpSync(join(root, 'LICENSE'), join(staged, 'LICENSE'));
  const readme = join(source, 'README.md');
  if (existsSync(readme)) cpSync(readme, join(staged, 'README.md'));
  else writeFileSync(join(staged, 'README.md'), `# ${name}\n\n${published.description}\n\nOne of the packages of ${repository.url.replace(/^git\+/, '').replace(/\.git$/, '')}, which are released together at one version.\n`);
  return { folder: staged, exports };
}

/** Installs the packed files in an empty project outside this repository, as an app would, and loads each. */
function tryOut(packed: readonly { library: Library; file: string; exports: Record<string, Target> }[]): void {
  const project = mkdtempSync(join(tmpdir(), 'packed-'));
  try {
    const scopes = [...new Set(packed.map(({ library }) => library.name.split('/')[0]))];
    // These versions are not on npm yet. If npm ever looked there for one, it would find an older one or none: so it can't look.
    writeFileSync(join(project, '.npmrc'), scopes.map((scope) => `${scope}:registry=http://127.0.0.1:9/\n`).join(''));
    writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'packed', private: true, type: 'module', dependencies: Object.fromEntries(packed.map(({ library, file }) => [library.name, `file:${join(out, file)}`])) }));
    run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], project);
    for (const { library, exports } of packed) {
      const installed = join(project, 'node_modules', library.name);
      for (const target of Object.values(exports).flatMap((each) => (typeof each === 'string' ? [each] : Object.values(each)))) if (!existsSync(join(installed, target))) fail(`${library.name} was packed without ${target}.`);
    }
    // Node loads every entry that was compiled for it. What ships as source is for a bundler, and is not loaded here.
    const loaded = packed.flatMap(({ library, exports }) =>
      Object.entries(exports)
        .filter(([, target]) => typeof target !== 'string' && target['default']?.endsWith('.js') === true)
        .map(([entry]) => join(library.name, entry).replaceAll('\\', '/')),
    );
    writeFileSync(join(project, 'load.mjs'), `${loaded.map((name) => `await import(${JSON.stringify(name)});`).join('\n')}\n`);
    run(process.execPath, ['load.mjs'], project);
    console.log(`Installed all ${packed.length} from their packed files in an empty project, and loaded their ${loaded.length} compiled entries in Node.`);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}

const all = libraries();
if (process.argv.includes('--names')) {
  console.log(all.map((library) => library.name).join('\n'));
} else {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const packed = all.map((library) => {
    const { folder, exports } = stage(library, all);
    const [{ filename }] = JSON.parse(run('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', out], folder)) as [{ filename: string }];
    console.log(`${library.name}@${version}  ${filename}`);
    return { library, file: filename, exports };
  });
  // What the release workflow reads: the files in the order to publish them, and what each must hash to.
  writeFileSync(join(out, 'PACKAGES'), packed.map(({ library, file }) => `${library.name}\t${version}\t${file}\n`).join(''));
  writeFileSync(join(out, 'SHA256SUMS'), packed.map(({ file }) => `${createHash('sha256').update(readFileSync(join(out, file))).digest('hex')}  ${file}\n`).join(''));
  if (!process.argv.includes('--no-try')) tryOut(packed);
}
