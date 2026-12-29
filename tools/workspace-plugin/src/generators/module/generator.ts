import type { Tree } from '@nx/devkit';
import { join } from 'node:path';
import { namesOf } from '../../names.ts';
import { appOf, editFile, mustBeNew, readFromFile, scopeOf, writeTemplates } from '../../workspace.ts';

export interface ModuleOptions {
  name: string;
  app?: string;
}

/**
 * A module is the methods of one feature. This makes one that keeps no record of its own, for
 * what an app does that is not adding, changing and removing records: a report, a search, a
 * call to something outside. It begins with one method, `available`, so that the module, its
 * place in the app and its test have something real to agree on. Replace it with the module's
 * own methods. For a kind of record, use the `feature` generator, which makes a module too.
 */
export default function module(tree: Tree, options: ModuleOptions): void {
  const name = namesOf(options.name, 'module name');
  const app = appOf(tree, options.app);
  const MODULES = `libs/isomorphic/${app}-core/src/app/modules.ts`;

  const taken = readFromFile(tree, MODULES, (source) => source.propertyNames(source.object('deviceModules')));
  if (taken.includes(name.camel)) throw new Error(`The app already has a module called "${name.camel}". Nothing was changed.`);
  mustBeNew(tree, `libs/isomorphic/${app}-core/src/features/${name.kebab}/${name.kebab}-module.ts`);

  writeTemplates(tree, join(import.meta.dirname, 'files'), { ...name, scope: scopeOf(tree), app });
  editFile(tree, MODULES, (source) => {
    source.addImport(`import { ${name.camel} } from '../features/${name.kebab}/${name.kebab}-module.ts';`);
    source.add(source.object('deviceModules'), name.camel);
  });
}
