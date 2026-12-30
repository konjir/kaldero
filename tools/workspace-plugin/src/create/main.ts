#!/usr/bin/env node
// Makes a new app in a folder of its own: the example app, under the app's name, on the shared
// packages as npm has them.
//
//   bunx @konjir/workspace-plugin <folder> --name="Field Notes" --scope=acme --appId=com.acme.fieldnotes
//
// It writes the files and stops. What to run next is printed at the end.
import { FsTree, flushChanges } from '@nx/devkit/internal';
import { cpSync, existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { check, create, type CreateOptions } from './create.ts';

const USAGE = `Usage: <folder> --name=<name> --scope=<scope> --appId=<id> [--app=<folder name>] [--description=<line>] [--packed=<folder>]

  <folder>       where to make the app: a folder that is not there yet, or is empty
  --name         the app's name as people see it: "Field Notes"
  --scope        the npm scope of the app's own packages, without the @: "acme"
  --appId        the app's ID in reverse-DNS form: "com.acme.fieldnotes". It names the app's data
                 folder, and must never change once the app is released
  --app          the app's folder name. Left out, it is the last part of the app ID
  --description  one line about the app
  --packed       a folder of packed packages (dist/packages, from "bun run pack") to install the
                 shared packages from, for a version that is not on npm
`;

function main(): void {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { name: { type: 'string' }, scope: { type: 'string' }, appId: { type: 'string' }, app: { type: 'string' }, description: { type: 'string' }, packed: { type: 'string' } },
  });
  const [folder, ...extra] = positionals;
  const { name, scope, appId } = values;
  if (folder === undefined || extra.length > 0 || name === undefined || scope === undefined || appId === undefined) throw new Error(USAGE);
  const options: CreateOptions = {
    name,
    scope,
    appId,
    ...(values.app === undefined ? {} : { app: values.app }),
    ...(values.description === undefined ? {} : { description: values.description }),
    ...(values.packed === undefined ? {} : { packed: values.packed }),
  };
  check(options);

  const template = join(import.meta.dirname, '../../template');
  if (!existsSync(template)) throw new Error('The template is not here. It is part of the published package: run this from there, or from dist/packages/workspace-plugin after "bun run pack".');
  const target = resolve(folder);
  const there = existsSync(target);
  if (there && readdirSync(target).length > 0) throw new Error(`${target} is not empty. Nothing was changed.`);

  try {
    cpSync(template, target, { recursive: true });
    // npm leaves a .gitignore out of a package, so the template has it under another name.
    renameSync(join(target, 'gitignore'), join(target, '.gitignore'));
    const tree = new FsTree(target, false);
    const { app, leftOver } = create(tree, options);
    flushChanges(target, tree.listChanges());
    if (leftOver.length > 0) throw new Error(`The template's own name is still in the app. That is a fault in the template:\n${leftOver.map((line) => `  ${line}`).join('\n')}`);
    process.stdout.write(`"${name}" is in ${target}, in apps/*/${app} and libs/*/${app}-*.\n\nNext:\n  cd ${folder}\n  git init --initial-branch=main\n  bun install\n  bun run check:all\n\nAGENTS.md there has the rules of the codebase, and README.md how to run the app.\n`);
  } catch (error) {
    // Half an app is worse than none.
    if (there) for (const entry of readdirSync(target)) rmSync(join(target, entry), { recursive: true, force: true });
    else rmSync(target, { recursive: true, force: true });
    throw error;
  }
}

try {
  main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
