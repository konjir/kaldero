import type { Tree } from '@nx/devkit';
import { join } from 'node:path';
import { namesOf } from '../../names.ts';
import { editFile, scopeOf, writeTemplates } from '../../workspace.ts';

export interface PortOptions {
  name: string;
}

/**
 * A port begins with one operation, `available`, so that its contract suite and its in-memory
 * adapter have something real to agree on. Replace it with the port's own operations, writing
 * each rule into the interface's comments and a test for it into the contract suite.
 */
export default function port(tree: Tree, options: PortOptions): void {
  const name = namesOf(options.name, 'port name');
  writeTemplates(tree, join(import.meta.dirname, 'files'), { ...name, scope: scopeOf(tree) });
  editFile(tree, 'libs/isomorphic/core/src/index.ts', (source) => source.addStatement(`export type { ${name.pascal} } from './ports/${name.kebab}.ts';`));
  editFile(tree, 'libs/isomorphic/contracts/src/index.ts', (source) => source.addStatement(`export { ${name.camel}Contract } from './${name.kebab}.ts';`));
  editFile(tree, 'libs/isomorphic/adapters-memory/src/index.ts', (source) => source.addStatement(`export { memory${name.pascal} } from './${name.kebab}.ts';`));
}
