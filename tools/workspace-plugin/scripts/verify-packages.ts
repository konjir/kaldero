// Proves the packages as npm will have them. It packs them, copies the repository to a
// temporary folder without the shared libraries, has the example app there depend on the packed
// files instead, runs every check, and deletes the copy. What is left in the copy is what an
// app's own repository holds: its libraries, its shells, and the settings of each runtime folder.
//
//   bun run verify-packages           the whole proof
//   bun run verify-packages --keep    the same, but the copy is kept and its path printed
//
// It runs on Node. Set TEST_BROWSERS (such as "chromium,webkit") to narrow the browsers used.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const root = join(import.meta.dirname, '../../..');
const packages = join(root, 'dist/packages');
const keep = process.argv.includes('--keep');

// A child process must find its own workspace, not this one.
const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('NX_')));
env['NX_DAEMON'] = 'false';
env['NX_NO_CLOUD'] = 'true';

class Failed extends Error {}

function run(command: string, args: readonly string[], cwd: string): void {
  console.log(`$ ${[command, ...args].join(' ')}`);
  const { status } = spawnSync(command, args, { cwd, env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (status !== 0) throw new Failed(`"${[command, ...args].join(' ')}" failed.`);
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Failed(message);
  console.log(`✓ ${message}`);
}

interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, string>;
}

let copy = '';
try {
  console.log('\n── 1. Pack every package');
  run('node', [join(root, 'tools/workspace-plugin/scripts/pack.ts')], root);
  /** Each published package: its name, the folder its source is in, and its packed file. */
  const published = readFileSync(join(packages, 'PACKAGES'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => line.split('\t'))
    .map(([name = '', , file = '']) => {
      const { repository } = JSON.parse(readFileSync(join(packages, name.split('/').at(-1) ?? '', 'package.json'), 'utf8')) as { repository: { directory: string } };
      return { name, folder: repository.directory, file: `file:${join(packages, file)}` };
    });

  console.log('\n── 2. Copy the repository, without the libraries that are published');
  copy = mkdtempSync(join(tmpdir(), 'packages-'));
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter((path) => path !== '' && existsSync(join(root, path)))
    // The lock file names the libraries left behind: the copy makes its own.
    .filter((path) => path !== 'bun.lock' && !published.some(({ folder }) => path.startsWith(`${folder}/`)));
  for (const path of files) {
    mkdirSync(dirname(join(copy, path)), { recursive: true });
    cpSync(join(root, path), join(copy, path));
  }
  expect(published.every(({ folder }) => !existsSync(join(copy, folder))), `none of the ${published.length} published libraries is in the copy`);

  console.log('\n── 3. Depend on the packed files');
  const packed = Object.fromEntries(published.map(({ name, file }) => [name, file]));
  for (const path of files.filter((each) => each.endsWith('package.json'))) {
    const manifest = JSON.parse(readFileSync(join(copy, path), 'utf8')) as Manifest;
    for (const needs of [manifest.dependencies, manifest.devDependencies]) {
      for (const name of Object.keys(needs ?? {})) if (needs !== undefined && packed[name] !== undefined) needs[name] = packed[name];
    }
    // Each packed package asks for the others by version. This gives it their packed files, since the versions are not on npm yet.
    if (path === 'package.json') manifest.overrides = packed;
    writeFileSync(join(copy, path), `${JSON.stringify(manifest, undefined, 2)}\n`);
  }
  // If the installer ever looked on npm for one of these, it would find an older one or none: so it can't look.
  const scopes = [...new Set(published.map(({ name }) => name.split('/')[0]?.slice(1)))];
  appendFileSync(join(copy, 'bunfig.toml'), `\n[install.scopes]\n${scopes.map((scope) => `${scope} = "http://127.0.0.1:9/"\n`).join('')}`);
  // The components of the UI package import each other through an alias, which each project that shows them points at the package.
  const ui = published.find(({ name }) => name.endsWith('/ui'));
  if (ui !== undefined) {
    for (const path of files.filter((each) => /(^|\/)tsconfig[^/]*\.json$/.test(each))) {
      const settings = readFileSync(join(copy, path), 'utf8');
      const pointed = settings.replaceAll(/"(?:\.\.\/)+(?:libs\/browser\/)?ui\/src\/lib/g, `"./node_modules/${ui.name}/src/lib`);
      if (pointed !== settings) writeFileSync(join(copy, path), pointed);
    }
  }
  run('bun', ['install'], copy);
  // The documents and the generators name those folders, as the places things are in the template. Nothing that is built or checked may.
  const pointing = files
    .filter((path) => !path.endsWith('.md') && !path.startsWith('tools/workspace-plugin/') && /\.(ts|json|svelte|css|html|toml|ya?ml)$/.test(path))
    .filter((path) => published.some(({ folder }) => readFileSync(join(copy, path), 'utf8').includes(`${folder}/`)));
  expect(pointing.length === 0, `nothing in the copy points at the folder of a published library${pointing.length === 0 ? '' : `: ${pointing.join(', ')} do`}`);

  console.log('\n── 4. Check the app on the packed packages');
  run('bun', ['x', 'nx', 'run-many', '-t', 'lint', 'typecheck', 'test', 'build'], copy);
  console.log('\nverify-packages passed.');
} catch (error) {
  if (!(error instanceof Failed)) throw error;
  console.error(`\n✗ ${error.message}`);
  process.exitCode = 1;
} finally {
  if (copy !== '') {
    if (keep) console.log(`The copy is kept at ${copy}`);
    else rmSync(copy, { recursive: true, force: true });
  }
}
