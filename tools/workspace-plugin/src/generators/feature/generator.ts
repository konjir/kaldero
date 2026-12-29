import type { Tree } from '@nx/devkit';
import { join } from 'node:path';
import { namesOf } from '../../names.ts';
import { appOf, editFile, mustBeNew, readFromFile, scopeOf, writeTemplates } from '../../workspace.ts';

export interface FeatureOptions {
  name: string;
  plural?: string;
  fields?: string;
  app?: string;
}

/** How a field of each type is declared, stored, shown and tested. */
const TYPES = {
  string: { zod: 'z.string()', sql: 'text not null', blank: "''", first: "'First'", second: "'Second'", toRow: (field: string) => `record.${field}`, fromRow: (cell: string) => `String(${cell})` },
  number: { zod: 'z.number()', sql: 'real not null', blank: '0', first: '1', second: '2', toRow: (field: string) => `record.${field}`, fromRow: (cell: string) => `Number(${cell})` },
  // SQLite has no boolean: it is stored as 1 or 0.
  boolean: { zod: 'z.boolean()', sql: 'integer not null', blank: 'false', first: 'true', second: 'false', toRow: (field: string) => `record.${field} ? 1 : 0`, fromRow: (cell: string) => `Number(${cell}) === 1` },
};

type FieldType = keyof typeof TYPES;

function fieldsOf(spec: string): { name: string; type: FieldType; column: string; label: string }[] {
  const fields = spec.split(',').map((pair) => {
    const [name = '', type = ''] = pair.split(':').map((part) => part.trim());
    if (!/^[a-z][A-Za-z0-9]*$/.test(name)) throw new Error(`The field name "${name}" must be in camel case, such as "title" or "dueDate".`);
    if (name === 'id') throw new Error('Every record already has an "id". Leave it out of the fields.');
    if (!Object.hasOwn(TYPES, type)) throw new Error(`The field "${name}" has the type "${type}". Use one of: ${Object.keys(TYPES).join(', ')}.`);
    const words = name.replaceAll(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
    return { name, type: type as FieldType, column: words.replaceAll(' ', '_'), label: words.charAt(0).toUpperCase() + words.slice(1) };
  });
  const repeated = fields.find((field, index) => fields.findIndex((other) => other.name === field.name) !== index);
  if (repeated !== undefined) throw new Error(`The field "${repeated.name}" is given twice.`);
  return fields;
}

export default function feature(tree: Tree, options: FeatureOptions): void {
  const name = namesOf(options.name, 'entity name');
  const plural = namesOf(options.plural ?? `${name.kebab}s`, 'plural');
  const scope = scopeOf(tree);
  const app = appOf(tree, options.app);
  // Everything a feature touches is in the app's own libraries: one per layer.
  const coreLib = `libs/isomorphic/${app}-core/src`;
  const SCHEMA = `libs/isomorphic/${app}-storage/src/schema.ts`;
  const MODULES = `${coreLib}/app/modules.ts`;
  const fields = fieldsOf(options.fields ?? 'title:string').map((field) => ({ ...field, ...TYPES[field.type] }));

  const taken = readFromFile(tree, MODULES, (source) => source.propertyNames(source.object('deviceModules')));
  if (taken.includes(plural.camel)) throw new Error(`The app already has a module called "${plural.camel}". Nothing was changed.`);
  mustBeNew(tree, `${coreLib}/features/${name.kebab}/${name.kebab}.ts`);

  // The table's migration is the next one in the database's history.
  const version = readFromFile(tree, SCHEMA, (source) => source.size(source.array('migrations'))) + 1;
  const migration = { version, file: `${String(version).padStart(4, '0')}-create-${name.kebab}`, constant: `create${name.pascal}Table` };

  writeTemplates(tree, join(import.meta.dirname, 'files'), { ...name, plural, pluralPascal: plural.pascal, scope, app, fields, migration, migrationFile: migration.file });

  const core = `./features/${name.kebab}`;
  editFile(tree, `${coreLib}/index.ts`, (source) => source.addStatement(`export { ${name.camel}Definition, ${name.camel}Input, type ${name.pascal}, type ${name.pascal}Input } from '${core}/${name.kebab}.ts';`));
  editFile(tree, `${coreLib}/app/definitions.ts`, (source) => {
    source.addImport(`import { ${name.camel}Definition } from '.${core}/${name.kebab}.ts';`);
    source.add(source.array('definitions'), `${name.camel}Definition`);
  });
  // The one place a feature's methods are listed. Every host is made from it: the UI's client, the commands, the check on each call.
  editFile(tree, MODULES, (source) => {
    source.addImport(`import { ${plural.camel} } from '.${core}/${name.kebab}-module.ts';`);
    source.add(source.object('deviceModules'), plural.camel);
  });
  editFile(tree, SCHEMA, (source) => {
    source.addImport(`import { ${migration.constant} } from './migrations/${migration.file}.ts';`);
    source.addImport(`import { ${name.camel}Table } from './tables/${name.kebab}.ts';`);
    source.add(source.array('migrations'), migration.constant);
    source.add(source.array('tables'), `${name.camel}Table`);
  });
  editFile(tree, `libs/browser/${app}-ui/src/lib/routes.ts`, (source) => {
    source.addImport("import ListIcon from '@lucide/svelte/icons/list';");
    source.addImport(`import ${plural.pascal} from './screens/${plural.pascal}.svelte';`);
    // Before the last route, so that the settings stay at the end of the navigation.
    source.add(source.array('routes'), `{ path: '/${plural.kebab}', label: '${plural.title}', icon: ListIcon, screen: ${plural.pascal} }`, 'before-last');
  });
}
