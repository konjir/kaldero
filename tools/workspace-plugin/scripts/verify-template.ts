// Proves the packages and the template, as an app will have them. It packs every package, makes
// an app from the packed plugin in a temporary folder, runs every generator there, checks the
// result, and deletes the folder. Then it runs the two generators that write into the shared
// libraries in a copy of this repository, where those libraries are.
//
//   bun run verify-template           the whole proof
//   bun run verify-template --keep    the same, but the folders are kept and their paths printed
//
// It runs on Node. Set TEST_BROWSERS (such as "chromium,webkit") to narrow the browsers used.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const root = join(import.meta.dirname, '../../..');
const packed = join(root, 'dist/packages');
const keep = process.argv.includes('--keep');

/** What the app is named. Made up, and nothing like the template's own name. */
const APP = { name: 'Field Notes', scope: 'fieldnotes', appId: 'org.example.fieldnotes' };
/** The app's folder in each of apps/browser, apps/electron, apps/cli, apps/vscode, apps/mcp and apps/server: it is the end of the app ID. */
const APP_FOLDER = 'fieldnotes';
/** The scope of the app's own packages, and the scope of the shared ones, which is this repository's. */
const scope = `@${APP.scope}`;
const shared = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name: string }).name.split('/')[0] ?? '';
const plugin = `${shared}/workspace-plugin`;

/** Files in the repository that are not part of it as others get it: the brief it was built from. */
const NOT_TEMPLATE = new Set(['initial-prompt.md']);

// A child process must find its own workspace, not this one.
const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('NX_')));
env['NX_DAEMON'] = 'false';
env['NX_NO_CLOUD'] = 'true';

/** The folder the commands run in: the app, and later the copy of this repository. */
let copy = '';
const folders: string[] = [];
let step = 0;

function say(message: string): void {
  step += 1;
  console.log(`\n── ${step}. ${message}`);
}

class Failed extends Error {}

/** Runs a command in the current folder, showing what it prints. */
function run(command: string, args: readonly string[], options: { mayFail?: boolean; cwd?: string } = {}): boolean {
  console.log(`$ ${[command, ...args].join(' ')}`);
  const { status } = spawnSync(command, args, { cwd: options.cwd ?? copy, env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (status !== 0 && options.mayFail !== true) throw new Failed(`"${[command, ...args].join(' ')}" failed.`);
  return status === 0;
}

function output(command: string, args: readonly string[], cwd = copy): string {
  return execFileSync(command, args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const generate = (generator: string, ...args: string[]): boolean => run('bun', ['x', 'nx', 'g', `${plugin}:${generator}`, ...args, '--no-interactive']);
const refused = (generator: string, ...args: string[]): boolean => !run('bun', ['x', 'nx', 'g', `${plugin}:${generator}`, ...args, '--no-interactive'], { mayFail: true });
const changes = (): string => output('git', ['status', '--porcelain', '--untracked-files=all']);
/** Every file git doesn't ignore: committed or not, and still there. */
const filesOf = (folder: string): string[] =>
  output('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], folder)
    .split('\0')
    .filter((path) => path !== '' && existsSync(join(folder, path)));

function write(path: string, content: string): void {
  mkdirSync(dirname(join(copy, path)), { recursive: true });
  writeFileSync(join(copy, path), content);
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Failed(message);
  console.log(`✓ ${message}`);
}

/** A new temporary folder that becomes the current one. Nx keeps its cache inside it, so that deleting the folder leaves nothing behind. */
function workIn(name: string, inside = ''): string {
  const made = mkdtempSync(join(tmpdir(), `${name}-`));
  folders.push(made);
  copy = join(made, inside);
  env['NX_CACHE_DIRECTORY'] = join(copy, '.nx/cache');
  env['NX_WORKSPACE_DATA_DIRECTORY'] = join(copy, '.nx/workspace-data');
  return made;
}

function commit(message: string): void {
  run('git', ['add', '--all']);
  run('git', ['-c', 'user.name=verify-template', '-c', 'user.email=verify-template@example.invalid', 'commit', '--quiet', '--no-gpg-sign', '--message', message]);
}

// ---- The made-up entity, and the tests that only this proof needs --------------------------------

const widget = { title: 'Made in the app', count: '3' };

const browserTest = `import { expect, test } from './fixtures.ts';

test('a widget made in the app is still there when the app is opened again', async ({ context, page }) => {
  await page.goto('./');
  await page.getByRole('link', { name: 'Widgets' }).click();
  await page.getByLabel('Title').fill('${widget.title}');
  await page.getByLabel('Count').fill('${widget.count}');
  await page.getByLabel('Done').check();
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('listitem')).toHaveText(/${widget.title}/);
  await expect(page.getByLabel('Title')).toHaveValue('');

  // Every tab is closed, and the app is opened afresh.
  const again = await context.newPage();
  await page.close();
  await again.goto('./#/widgets');
  await expect(again.getByRole('listitem')).toHaveText(/${widget.title}/);

  await again.getByRole('button', { name: 'Delete ${widget.title}' }).click();
  await expect(again.getByText('Nothing here yet.')).toBeVisible();
});
`;

const electronTest = `import { expect, test } from './fixtures.ts';

test('a widget made in the app is still there when the app is closed and opened again', async ({ launch }) => {
  const first = await launch();
  await first.page.getByRole('link', { name: 'Widgets' }).click();
  await first.page.getByLabel('Title').fill('${widget.title}');
  await first.page.getByLabel('Count').fill('${widget.count}');
  await first.page.getByRole('button', { name: 'Add' }).click();
  await expect(first.page.getByRole('listitem')).toHaveText(/${widget.title}/);
  await first.app.close();

  const second = await launch();
  await second.page.getByRole('link', { name: 'Widgets' }).click();
  await expect(second.page.getByRole('listitem')).toHaveText(/${widget.title}/);
});
`;

const vscodeTest = `import { expect, test } from './fixtures.ts';

test('a widget made in the editor is still there when the editor is closed and opened again', async ({ editor }) => {
  const first = await editor.launch();
  await first.ui.getByRole('link', { name: 'Widgets' }).click();
  await first.ui.getByLabel('Title').fill('${widget.title}');
  await first.ui.getByLabel('Count').fill('${widget.count}');
  await first.ui.getByRole('button', { name: 'Add' }).click();
  await expect(first.ui.getByRole('listitem')).toHaveText(/${widget.title}/);
  await first.app.close();

  const second = await editor.launch();
  await second.ui.getByRole('link', { name: 'Widgets' }).click();
  await expect(second.ui.getByRole('listitem')).toHaveText(/${widget.title}/);
});
`;

// Nothing in this test, or anywhere else, was written to make widgets sync: the feature
// generator's entity definition is all the engine needs.
// It runs beside the desktop app's tests, because that app is where the app's own code meets the
// Node adapters. It opens no window: Playwright is only the test runner.
const syncTest = `import { expect, test } from '@playwright/test';
import { deviceModules, type Api } from '${scope}/${APP_FOLDER}-core';
import { schema } from '${scope}/${APP_FOLDER}-storage';
import { folderRemoteStore, nodeStorage } from '${shared}/adapters-node';
import { startDevice } from '${shared}/adapters-standard';
import { compose, createClient } from '${shared}/client-api';
import { deviceOwner } from '${shared}/core';
import { sync } from '${shared}/sync';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function device(folder: string) {
  const started = await startDevice(schema, nodeStorage(folder));
  const handle = compose(deviceModules, started);
  return { sessions: started.sessions, close: () => started.close(), api: createClient<Api>((method, input) => handle(method, input, deviceOwner)) };
}

test('widgets sync between two devices through a folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'two-devices-'));
  const laptop = await device(join(root, 'laptop'));
  const phone = await device(join(root, 'phone'));
  try {
    const remote = folderRemoteStore(join(root, 'remote'));
    const made = await laptop.api.widgets.create({ title: 'Made on the laptop', count: 1, done: false });
    await sync(laptop.sessions.current().space, remote);

    // The phone joins the laptop's space and takes what is in the folder.
    const joined = await phone.sessions.open(laptop.sessions.current().space.device.spaceId);
    await sync(joined.space, remote);
    await phone.sessions.makeCurrent(joined);
    expect((await phone.api.widgets.list()).items).toEqual([made]);

    // Each device then changes a different field of the same widget, and the phone adds one.
    await phone.api.widgets.update({ ...made, done: true });
    await laptop.api.widgets.update({ ...made, count: 5 });
    const added = await phone.api.widgets.create({ title: 'Made on the phone', count: 2, done: false });
    await sync(phone.sessions.current().space, remote);
    await sync(laptop.sessions.current().space, remote);
    await sync(phone.sessions.current().space, remote);

    const merged = { ...made, count: 5, done: true };
    const byTitle = { orderBy: [{ field: 'title' as const }] };
    expect((await laptop.api.widgets.list(byTitle)).items).toEqual([merged, added]);
    expect((await phone.api.widgets.list(byTitle)).items).toEqual([merged, added]);

    // A delete travels too.
    await laptop.api.widgets.remove({ id: added.id });
    await sync(laptop.sessions.current().space, remote);
    await sync(phone.sessions.current().space, remote);
    expect((await phone.api.widgets.list()).items).toEqual([merged]);
  } finally {
    await laptop.close();
    await phone.close();
    await rm(root, { recursive: true, force: true });
  }
});
`;

// Nothing was written to give widgets commands either: the command line has one for every
// method of every module, with a flag for each field.
const cliTest = `import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { DATA_VARIABLE } from '../src/command.ts';

const built = fileURLToPath(new URL('../dist/cli.mjs', import.meta.url));

it('a widget made by one run of the command is still there in the next', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cli-widgets-'));
  const run = async (...argv: string[]): Promise<unknown> => JSON.parse((await promisify(execFile)(process.execPath, [built, ...argv], { env: { ...process.env, [DATA_VARIABLE]: join(root, 'data') } })).stdout);
  try {
    const made = await run('widgets', 'create', '--title', '${widget.title}', '--count', '${widget.count}', '--done', 'false');
    expect(made).toMatchObject({ title: '${widget.title}', count: ${widget.count}, done: false });
    expect(await run('widgets', 'list')).toMatchObject({ items: [made] });
    expect(await run('widgets', 'get', '--id', (made as { id: string }).id)).toEqual(made);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
`;

// ---- The proof ---------------------------------------------------------------------------------

/** An app, made from the packed plugin as `bunx` would run it, on the packed packages. */
function anApp(): void {
  say('Pack every package, and try each');
  run('node', [join(root, 'tools/workspace-plugin/scripts/pack.ts')], { cwd: root });

  say('Make an app from the packed plugin');
  const made = workIn('verify-template', APP_FOLDER);
  // The plugin's command, installed as it would be from npm, in a folder beside the app.
  const tool = join(made, 'tool');
  mkdirSync(tool);
  writeFileSync(join(tool, 'package.json'), JSON.stringify({ name: 'tool', private: true }));
  const pluginFile = readFileSync(join(packed, 'PACKAGES'), 'utf8').split('\n').map((line) => line.split('\t')).find(([name]) => name === plugin)?.[2] ?? '';
  run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error', join(packed, pluginFile)], { cwd: tool });
  const create = (...args: string[]): boolean => run(join(tool, 'node_modules/.bin/create-app'), args, { cwd: made, mayFail: true });
  const named = [`--name=${APP.name}`, `--scope=${APP.scope}`, `--appId=${APP.appId}`, `--packed=${packed}`];
  expect(!create(APP_FOLDER, `--name=${APP.name}`, `--scope=${APP.scope}`, '--appId=Not An ID'), 'An app ID that is not one is refused');
  expect(!existsSync(copy), 'and nothing was written');
  expect(create(APP_FOLDER, ...named), 'The app is made');
  expect(!create(APP_FOLDER, ...named), 'A folder that is not empty is refused');
  run('git', ['init', '--quiet', '--initial-branch=main']);
  commit('The app as made');

  // Where the packed files are is written in the app, and may itself hold the template's name. Nothing else may.
  const leftOver = filesOf(copy).flatMap((path) => {
    const bytes = readFileSync(join(copy, path));
    if (bytes.includes(0)) return [];
    return bytes.toString('utf8').replaceAll(packed, '').split('\n').flatMap((line, index) => (/starter/i.test(line) ? [`${path}:${index + 1}: ${line.trim().slice(0, 120)}`] : []));
  });
  if (leftOver.length > 0) console.log(leftOver.join('\n'));
  expect(leftOver.length === 0, 'Nothing of the template’s own name is left in the app');
  const appFolders = [`apps/browser/${APP_FOLDER}`, `apps/electron/${APP_FOLDER}`, `apps/cli/${APP_FOLDER}`, `apps/vscode/${APP_FOLDER}`, `apps/mcp/${APP_FOLDER}`, `apps/server/${APP_FOLDER}`, ...['core', 'storage', 'memory'].map((layer) => `libs/isomorphic/${APP_FOLDER}-${layer}`), `libs/browser/${APP_FOLDER}-ui`];
  expect(appFolders.every((each) => existsSync(join(copy, each, 'package.json'))), `The app's folders carry its name: ${appFolders.join(', ')}`);
  const projects = filesOf(copy).filter((path) => /^(apps|libs)\/[^/]+\/[^/]+\/package\.json$/.test(path));
  expect(projects.length === appFolders.length, `and they are all the projects there are: the shared libraries are not in the app`);
  const mentioned = filesOf(copy).filter((path) => path.endsWith('.md')).flatMap((path) => [...readFileSync(join(copy, path), 'utf8').matchAll(/`((?:node_modules\/[^`\s]+|docs)\/[a-z-]+\.md)`/g)].map(([, document = '']) => document));
  expect(mentioned.length > 0, `The app's pages name ${new Set(mentioned).size} documents`);

  say('Install');
  run('bun', ['install']);
  const missing = [...new Set(mentioned)].filter((document) => !existsSync(join(copy, document)));
  expect(missing.length === 0, `Every document the app's pages name is there${missing.length === 0 ? '' : `. Missing: ${missing.join(', ')}`}`);
  commit('Installed');

  say('A dry run changes nothing');
  const before = changes();
  for (const [generator, ...args] of [
    ['port', '--name=key-store'],
    ['feature', '--name=widget'],
    ['module', '--name=price-list'],
    ['shell', '--name=kiosk'],
    ['adapter', '--port=blob-store', '--name=cloud'],
  ] as const) {
    generate(generator, ...args, '--dry-run');
  }
  expect(changes() === before, 'After five dry runs, no file has changed');

  say('Run every generator');
  // A port of the app's own, and an adapter for it in a new package that runs on Node.
  generate('port', '--name=key-store');
  generate('adapter', '--port=key-store', '--name=keychain', '--runtime=server');
  // Two adapters for shared ports, in one new package that runs anywhere, the second added to the first's package.
  generate('adapter', '--port=remote-store', '--name=cloud');
  generate('adapter', '--port=blob-store', '--name=cloud');
  // And one that is tested in real browsers.
  generate('adapter', '--port=storage-info', '--name=webview', '--runtime=browser');
  generate('feature', '--name=widget', '--fields=title:string,count:number,done:boolean');
  generate('feature', '--name=category', '--plural=categories');
  generate('module', '--name=price-list');
  generate('migration', '--entity=widget', '--name=add-priority');
  generate('shell', '--name=kiosk');
  generate('shell', '--name=worker', '--runtime=server');
  const made2 = [
    ...['contracts', 'adapters-memory', 'adapters-cloud'].map((library) => `libs/isomorphic/${APP_FOLDER}-${library}`),
    `libs/server/${APP_FOLDER}-adapters-keychain`,
    `libs/browser/${APP_FOLDER}-adapters-webview`,
    `apps/browser/${APP_FOLDER}-kiosk`,
    `apps/server/${APP_FOLDER}-worker`,
  ];
  expect(made2.every((project) => existsSync(join(copy, project, 'package.json'))), `Each new project is in its runtime's folder and carries the app's name: ${made2.join(', ')}`);

  say('Generators never overwrite');
  const generated = changes();
  for (const [generator, ...args] of [
    ['port', '--name=key-store'],
    ['feature', '--name=widget'],
    ['module', '--name=price-list'],
    ['module', '--name=widgets'],
    ['shell', '--name=kiosk'],
    ['adapter', '--port=blob-store', '--name=cloud'],
    ['adapter', '--port=sql-driver', '--name=cloud'],
  ] as const) {
    expect(refused(generator, ...args), `${generator} ${args.join(' ')} is refused`);
  }
  expect(changes() === generated, 'The refused generators changed nothing');

  say('Add the tests that create a record and find it after a restart, and the two-device sync');
  write(`apps/browser/${APP_FOLDER}/test/widgets.test.ts`, browserTest);
  write(`apps/electron/${APP_FOLDER}/test/widgets.test.ts`, electronTest);
  write(`apps/electron/${APP_FOLDER}/test/widgets-sync.test.ts`, syncTest);
  write(`apps/cli/${APP_FOLDER}/test/widgets.test.ts`, cliTest);
  write(`apps/vscode/${APP_FOLDER}/test/widgets.test.ts`, vscodeTest);
  // The sync test calls the engine itself, which the desktop app does not do yet, so the app gains that dependency, as it has the other shared packages.
  const manifestPath = join(copy, `apps/electron/${APP_FOLDER}/package.json`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { devDependencies: Record<string, string> };
  const core = JSON.parse(readFileSync(join(copy, `libs/isomorphic/${APP_FOLDER}-core/package.json`), 'utf8')) as { dependencies: Record<string, string> };
  manifest.devDependencies[`${shared}/sync`] = core.dependencies[`${shared}/sync`] ?? '';
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  run('bun', ['install']);

  say('Run check: lint, typecheck, tests and build for everything that changed');
  run('bun', ['run', 'check']);
  const all = JSON.parse(output('bun', ['x', 'nx', 'show', 'projects', '--json'])) as string[];
  const affected = new Set(JSON.parse(output('bun', ['x', 'nx', 'show', 'projects', '--affected', '--json'])) as string[]);
  expect(all.length === appFolders.length + made2.length && all.every((name) => affected.has(name)), `check covered all ${all.length} projects, the generated ones included`);
}

/**
 * The same two generators, where the shared libraries are written: a copy of this repository.
 * There a port and an adapter go into the shared libraries, and are every app's.
 */
function theSharedLibraries(): void {
  say('Copy this repository, and add a shared port and two shared adapters');
  workIn('verify-shared');
  const files = filesOf(root).filter((path) => !NOT_TEMPLATE.has(path));
  for (const path of files) cpSync(join(root, path), join(copy, path), { recursive: true });
  run('git', ['init', '--quiet', '--initial-branch=main']);
  commit('The repository as it is');
  run('bun', ['install', '--frozen-lockfile']);
  generate('port', '--name=key-store');
  generate('adapter', '--port=key-store', '--name=keychain', '--runtime=server');
  generate('adapter', '--port=blob-store', '--name=cloud');
  const made = ['libs/isomorphic/core/src/ports/key-store.ts', 'libs/isomorphic/contracts/src/key-store.ts', 'libs/isomorphic/adapters-memory/src/key-store.ts', 'libs/server/adapters-keychain/package.json', 'libs/isomorphic/adapters-cloud/package.json'];
  expect(made.every((path) => existsSync(join(copy, path))), `They are in the shared libraries: ${made.join(', ')}`);
  expect(refused('port', '--name=key-store'), 'port --name=key-store is refused the second time');

  say('Check the libraries they touched');
  run('bun', ['x', 'nx', 'run-many', '-t', 'lint', 'typecheck', 'test', '-p', ...['core', 'contracts', 'adapters-memory', 'adapters-keychain', 'adapters-cloud'].map((library) => `${shared}/${library}`)]);
}

let failure: unknown;
let failedAt = 0;
try {
  anApp();
  theSharedLibraries();
} catch (error) {
  failure = error;
  failedAt = step;
}
if (folders.length > 0) {
  if (keep) console.log(`\nKept: ${folders.join(', ')}`);
  else {
    say('Delete the folders');
    for (const made of folders) rmSync(made, { recursive: true, force: true, maxRetries: 3 });
  }
}
if (failure === undefined) console.log('\nverify-template passed.');
else {
  console.error(`\nverify-template FAILED at step ${failedAt}: ${failure instanceof Failed ? failure.message : String(failure)}`);
  if (!(failure instanceof Failed)) console.error(failure);
  process.exitCode = 1;
}
