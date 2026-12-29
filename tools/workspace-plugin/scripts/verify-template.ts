// Proves the template without a sample app in it. It copies the repository to a temporary
// folder, names the copy, runs every generator there, checks the result, and deletes the copy.
//
//   bun run verify-template           the whole proof
//   bun run verify-template --keep    the same, but the copy is kept and its path printed
//
// It runs on Node. Set TEST_BROWSERS (such as "chromium,webkit") to narrow the browsers used.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const root = join(import.meta.dirname, '../../..');
const keep = process.argv.includes('--keep');

/** What the copy is named. Made up, and nothing like the template's own name. */
const APP = { name: 'Field Notes', scope: 'fieldnotes', appId: 'org.example.fieldnotes' };
/** The app's folder in each of apps/browser, apps/electron, apps/cli, apps/vscode, apps/mcp and apps/server: init takes it from the end of the app ID. */
const APP_FOLDER = 'fieldnotes';
const scope = `@${APP.scope}`;
const plugin = `${scope}/workspace-plugin`;

/** Files in the repository that are not part of the template: the brief it was built from. */
const NOT_TEMPLATE = new Set(['initial-prompt.md']);

// A child process must find its own workspace, not this one.
const env: NodeJS.ProcessEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('NX_')));
env['NX_DAEMON'] = 'false';
env['NX_NO_CLOUD'] = 'true';

let copy = '';
let step = 0;

function say(message: string): void {
  step += 1;
  console.log(`\n── ${step}. ${message}`);
}

class Failed extends Error {}

/** Runs a command in the copy, showing what it prints. */
function run(command: string, args: readonly string[], options: { mayFail?: boolean } = {}): boolean {
  console.log(`$ ${[command, ...args].join(' ')}`);
  const { status } = spawnSync(command, args, { cwd: copy, env, stdio: 'inherit' });
  if (status !== 0 && options.mayFail !== true) throw new Failed(`"${[command, ...args].join(' ')}" failed.`);
  return status === 0;
}

function output(command: string, args: readonly string[], cwd = copy): string {
  return execFileSync(command, args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const generate = (generator: string, ...args: string[]): boolean => run('bun', ['x', 'nx', 'g', `${plugin}:${generator}`, ...args, '--no-interactive']);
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
import { folderRemoteStore, nodeStorage } from '${scope}/adapters-node';
import { startDevice } from '${scope}/adapters-standard';
import { compose, createClient } from '${scope}/client-api';
import { deviceOwner } from '${scope}/core';
import { deviceModules, type Api } from '${scope}/${APP_FOLDER}-core';
import { schema } from '${scope}/${APP_FOLDER}-storage';
import { sync } from '${scope}/sync';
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

function verify(): void {
  say('Copy the repository to a temporary folder');
  copy = mkdtempSync(join(tmpdir(), 'verify-template-'));
  // Nx keeps a workspace's cache in the home folder once the workspace has a commit. The copy's
  // is kept inside the copy, so that deleting the copy leaves nothing behind.
  env['NX_CACHE_DIRECTORY'] = join(copy, '.nx/cache');
  env['NX_WORKSPACE_DATA_DIRECTORY'] = join(copy, '.nx/workspace-data');
  const files = filesOf(root).filter((path) => !NOT_TEMPLATE.has(path));
  for (const path of files) cpSync(join(root, path), join(copy, path), { recursive: true });
  console.log(`${files.length} files copied to ${copy}`);
  run('git', ['init', '--quiet', '--initial-branch=main']);
  run('git', ['add', '--all']);
  run('git', ['-c', 'user.name=verify-template', '-c', 'user.email=verify-template@example.invalid', 'commit', '--quiet', '--no-gpg-sign', '--message', 'The template as cloned']);

  say('Install, once');
  run('bun', ['install', '--frozen-lockfile']);

  say('Name the app with init');
  run('bun', ['x', 'nx', 'g', '@konjir/workspace-plugin:init', `--name=${APP.name}`, `--scope=${APP.scope}`, `--appId=${APP.appId}`, '--no-interactive']);
  const leftOver = filesOf(copy).flatMap((path) => {
    const bytes = readFileSync(join(copy, path));
    if (bytes.includes(0)) return [];
    return bytes.toString('utf8').split('\n').flatMap((line, index) => (/starter/i.test(line) ? [`${path}:${index + 1}: ${line.trim().slice(0, 120)}`] : []));
  });
  if (leftOver.length > 0) console.log(leftOver.join('\n'));
  expect(leftOver.length === 0, 'Nothing of the template’s own name is left after init');
  const appFolders = [`apps/browser/${APP_FOLDER}`, `apps/electron/${APP_FOLDER}`, `apps/cli/${APP_FOLDER}`, `apps/vscode/${APP_FOLDER}`, `apps/mcp/${APP_FOLDER}`, `apps/server/${APP_FOLDER}`, ...['core', 'storage', 'memory'].map((layer) => `libs/isomorphic/${APP_FOLDER}-${layer}`), `libs/browser/${APP_FOLDER}-ui`];
  expect(appFolders.every((folder) => existsSync(join(copy, folder, 'package.json'))), `The app's folders carry its name: ${appFolders.join(', ')}`);
  const oldFolders = appFolders.map((folder) => folder.replace(APP_FOLDER, 'starter')).filter((folder) => existsSync(join(copy, folder)));
  expect(oldFolders.length === 0, `Nothing is left in the folders they had before${oldFolders.length === 0 ? '' : `: ${oldFolders.join(', ')}`}`);
  expect(!run('bun', ['x', 'nx', 'g', `${plugin}:init`, '--name=Again', '--scope=again', '--appId=org.example.again', '--no-interactive'], { mayFail: true }), 'init is gone once it has run, so it cannot run twice');

  say('A dry run changes nothing');
  const named = changes();
  for (const [generator, ...args] of [
    ['port', '--name=key-store'],
    ['feature', '--name=widget'],
    ['module', '--name=price-list'],
    ['shell', '--name=kiosk'],
    ['adapter', '--port=blob-store', '--name=cloud'],
  ] as const) {
    generate(generator, ...args, '--dry-run');
  }
  expect(changes() === named, 'After five dry runs, no file has changed');

  say('Run every generator');
  generate('port', '--name=key-store');
  // An adapter for the new port, in a new package that runs on Node.
  generate('adapter', '--port=key-store', '--name=keychain', '--runtime=server');
  // Two adapters in one new package that runs anywhere, the second added to the first's package.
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
  const made = ['libs/server/adapters-keychain', 'libs/isomorphic/adapters-cloud', 'libs/browser/adapters-webview', `apps/browser/${APP_FOLDER}-kiosk`, `apps/server/${APP_FOLDER}-worker`];
  expect(made.every((project) => existsSync(join(copy, project, 'package.json'))), `Each new project is in its runtime's folder, and each new shell carries the app's name: ${made.join(', ')}`);

  say('Generators never overwrite');
  const before = changes();
  for (const [generator, ...args] of [
    ['port', '--name=key-store'],
    ['feature', '--name=widget'],
    ['module', '--name=price-list'],
    ['module', '--name=widgets'],
    ['shell', '--name=kiosk'],
    ['adapter', '--port=blob-store', '--name=cloud'],
    ['adapter', '--port=sql-driver', '--name=cloud'],
  ] as const) {
    expect(!run('bun', ['x', 'nx', 'g', `${plugin}:${generator}`, ...args, '--no-interactive'], { mayFail: true }), `${generator} ${args.join(' ')} is refused`);
  }
  expect(changes() === before, 'The refused generators changed nothing');

  say('Add the tests that create a record and find it after a restart, and the two-device sync');
  write(`apps/browser/${APP_FOLDER}/test/widgets.test.ts`, browserTest);
  write(`apps/electron/${APP_FOLDER}/test/widgets.test.ts`, electronTest);
  write(`apps/electron/${APP_FOLDER}/test/widgets-sync.test.ts`, syncTest);
  write(`apps/cli/${APP_FOLDER}/test/widgets.test.ts`, cliTest);
  write(`apps/vscode/${APP_FOLDER}/test/widgets.test.ts`, vscodeTest);
  // The sync test calls the engine itself, which the desktop app does not do yet, so the app gains that dependency.
  const manifestPath = join(copy, `apps/electron/${APP_FOLDER}/package.json`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { devDependencies: Record<string, string> };
  manifest.devDependencies[`${scope}/sync`] = 'workspace:*';
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  run('bun', ['install']);

  say('Run check: lint, typecheck, tests and build for everything that changed');
  run('bun', ['run', 'check']);
  const projects = JSON.parse(output('bun', ['x', 'nx', 'show', 'projects', '--json'])) as string[];
  const affected = new Set(JSON.parse(output('bun', ['x', 'nx', 'show', 'projects', '--affected', '--json'])) as string[]);
  expect(projects.length > 0 && projects.every((name) => affected.has(name)), `check covered all ${projects.length} projects, the generated ones included`);
}

let failure: unknown;
let failedAt = 0;
try {
  verify();
} catch (error) {
  failure = error;
  failedAt = step;
}
if (copy !== '') {
  if (keep) console.log(`\nKept: ${copy}`);
  else {
    say('Delete the folder');
    rmSync(copy, { recursive: true, force: true, maxRetries: 3 });
  }
}
if (failure === undefined) console.log('\nverify-template passed.');
else {
  console.error(`\nverify-template FAILED at step ${failedAt}: ${failure instanceof Failed ? failure.message : String(failure)}`);
  if (!(failure instanceof Failed)) console.error(failure);
  process.exitCode = 1;
}
