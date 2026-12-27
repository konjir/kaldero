import { logger, type Tree } from '@nx/devkit';
import { join } from 'node:path';
import { namesOf } from '../../names.ts';
import { appOf, editFile, readFromFile, scopeOf, writeTemplates } from '../../workspace.ts';

export interface MigrationOptions {
  entity: string;
  name: string;
  app?: string;
}

/** A value of each field type, for the record that the generated test brings forward from the old version. */
const SAMPLES = [
  ['z.string', "'text'"],
  ['z.number', '1'],
  ['z.boolean', 'true'],
] as const;

/**
 * A change to an entity's fields is two changes that go together: one to the database, and one
 * to how changes written before are read. This makes both, numbered and registered, and a test
 * that reads a record written by the version before. Both begin by changing nothing.
 */
export default function migration(tree: Tree, options: MigrationOptions): void {
  const entity = namesOf(options.entity, 'entity name');
  const step = namesOf(options.name, 'migration name');
  const app = appOf(tree, options.app);
  const SCHEMA = `libs/isomorphic/${app}-storage/src/schema.ts`;
  const entityFile = `libs/isomorphic/${app}-core/src/features/${entity.kebab}/${entity.kebab}.ts`;
  if (!tree.exists(entityFile)) throw new Error(`There is no entity "${entity.kebab}": ${entityFile} is missing. The feature generator makes one.`);

  const version = readFromFile(tree, SCHEMA, (source) => source.size(source.array('migrations'))) + 1;
  const { from, written, unknown } = readFromFile(tree, entityFile, (source) => {
    const input = source.object(`${entity.camel}Input`);
    const samples = source.propertyNames(input).map((field) => {
      const declared = source.textOf(source.property(input, field));
      return { field, sample: SAMPLES.find(([type]) => declared.startsWith(type))?.[1] };
    });
    return {
      from: Number(source.textOf(source.property(source.object(`${entity.camel}Definition`), 'schemaVersion'))),
      written: samples.flatMap(({ field, sample }) => (sample === undefined ? [] : [`${field}: ${sample}`])),
      unknown: samples.filter(({ sample }) => sample === undefined).map(({ field }) => field),
    };
  });
  if (!Number.isInteger(from) || from < 1) throw new Error(`${entityFile}: the schemaVersion of ${entity.camel}Definition must be a whole number written as a number.`);
  const to = from + 1;
  const upcaster = `${entity.camel}V${from}ToV${to}`;
  const constant = `${step.camel}Migration`;
  const file = `${String(version).padStart(4, '0')}-${step.kebab}`;

  writeTemplates(tree, join(import.meta.dirname, 'files'), { ...entity, scope: scopeOf(tree), app, step, version, from, to, upcaster, constant, migrationFile: file, written });

  editFile(tree, entityFile, (source) => {
    source.addImport(`import { ${upcaster} } from './upcast-${from}-to-${to}.ts';`);
    const definition = source.object(`${entity.camel}Definition`);
    source.replace(source.property(definition, 'schemaVersion'), String(to));
    source.add(source.property(definition, 'upcasters'), `${from}: ${upcaster}`);
  });
  editFile(tree, SCHEMA, (source) => {
    source.addImport(`import { ${constant} } from './migrations/${file}.ts';`);
    source.add(source.array('migrations'), constant);
  });

  if (unknown.length > 0) logger.warn(`The test's record of what version ${from} wrote leaves out ${unknown.join(', ')}: add ${unknown.length === 1 ? 'it' : 'them'} in libs/isomorphic/${app}-memory/test/features/${entity.kebab}-schema-v${to}.test.ts.`);
}
