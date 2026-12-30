import type { Tree } from '@nx/devkit';
import { join } from 'node:path';
import { namesOf } from '../../names.ts';
import { appOf, createLibrary, editFile, hasSharedLibraries, install, scopeOf, SHARED, sharedRange, writeTemplates } from '../../workspace.ts';

export interface PortOptions {
  name: string;
  app?: string;
}

/** The three libraries a port is written in, and the names their code is imported by. */
export interface PortHome {
  readonly core: string;
  readonly contracts: string;
  readonly memory: string;
  readonly corePackage: string;
  readonly contractsPackage: string;
}

/**
 * Where a port goes. In the repository the shared libraries are written in, into them: the
 * port is then every app's. In an app's own repository, into the app's own libraries of the
 * same three kinds, which carry its name.
 */
export function portHome(tree: Tree, app: string | undefined): PortHome & { app?: string } {
  if (hasSharedLibraries(tree)) {
    return { core: 'libs/isomorphic/core', contracts: 'libs/isomorphic/contracts', memory: 'libs/isomorphic/adapters-memory', corePackage: `${SHARED}/core`, contractsPackage: `${SHARED}/contracts` };
  }
  const name = appOf(tree, app);
  const own = `${scopeOf(tree)}/${name}`;
  return { app: name, core: `libs/isomorphic/${name}-core`, contracts: `libs/isomorphic/${name}-contracts`, memory: `libs/isomorphic/${name}-adapters-memory`, corePackage: `${own}-core`, contractsPackage: `${own}-contracts` };
}

/**
 * A port begins with one operation, `available`, so that its contract suite and its in-memory
 * adapter have something real to agree on. Replace it with the port's own operations, writing
 * each rule into the interface's comments and a test for it into the contract suite.
 */
export default function port(tree: Tree, options: PortOptions): (() => void) | undefined {
  const name = namesOf(options.name, 'port name');
  const home = portHome(tree, options.app);
  const files = join(import.meta.dirname, 'files');
  // An app's first port of its own makes the two libraries that the shared ports have already.
  let made = false;
  if (home.app !== undefined) {
    const tags = (layer: string): string[] => [`layer:${layer}`, `scope:${home.app}`];
    const shared = sharedRange(tree, home.app);
    if (!tree.exists(`${home.contracts}/package.json`)) {
      made = true;
      createLibrary(tree, home.contracts, {
        name: home.contractsPackage,
        description: "One behavior suite for each of the app's own ports.",
        tags: tags('contracts'),
        dependencies: { [home.corePackage]: 'workspace:*', [`${SHARED}/contracts`]: shared },
      });
    }
    if (!tree.exists(`${home.memory}/package.json`)) {
      made = true;
      createLibrary(tree, home.memory, {
        name: `${home.corePackage.slice(0, -'-core'.length)}-adapters-memory`,
        description: "In-memory adapters for the app's own ports, for tests.",
        tags: tags('adapter'),
        dependencies: { [home.corePackage]: 'workspace:*' },
        devDependencies: { [home.contractsPackage]: 'workspace:*' },
        test: { types: ['bun'] },
      });
    }
  }
  const values = { ...name, corePackage: home.corePackage, contractsPackage: home.contractsPackage, testApi: home.app === undefined ? './test-api.ts' : `${SHARED}/contracts` };
  writeTemplates(tree, join(files, 'core'), values, `${home.core}/src/ports`);
  writeTemplates(tree, join(files, 'contracts'), values, `${home.contracts}/src`);
  writeTemplates(tree, join(files, 'memory'), values, home.memory);
  editFile(tree, `${home.core}/src/index.ts`, (source) => source.addStatement(`export type { ${name.pascal} } from './ports/${name.kebab}.ts';`));
  editFile(tree, `${home.contracts}/src/index.ts`, (source) => source.addStatement(`export { ${name.camel}Contract } from './${name.kebab}.ts';`));
  editFile(tree, `${home.memory}/src/index.ts`, (source) => source.addStatement(`export { memory${name.pascal} } from './${name.kebab}.ts';`));
  return made ? install(tree) : undefined;
}
