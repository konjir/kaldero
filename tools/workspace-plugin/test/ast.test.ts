import { describe, expect, it } from 'vitest';
import { editSource, readSource } from '../src/ast.ts';
import { namesOf } from '../src/names.ts';

const registry = `import { a } from './a.ts';
import type { B } from './b.ts';

/** A list. */
export const many: readonly B[] = [
  a,
];
export const none: readonly B[] = [];
export const oneLine = [a, 'b'] as const;
export const methods = {
  'x.one': a,
  // a comment with a , in it
  'x.two': a
} satisfies Record<string, unknown>;

export function createApi(ports: B) {
  return {
    storage: a(ports),
  };
}

export const entity = define({
  name: 'entity',
  schemaVersion: 1,
  upcasters: {},
});

export interface Ports {
  /** The first. */
  readonly first: B;
  // The second,
  // on two lines.
  readonly second: B;
}
`;

describe('editing a file through its syntax tree', () => {
  it('adds to arrays and objects, whether they are empty, on one line or on several', () => {
    const result = editSource('registry.ts', registry, (source) => {
      source.addImport("import { c } from './c.ts';");
      source.add(source.array('many'), 'c');
      source.add(source.array('none'), 'c');
      source.add(source.array('oneLine'), 'c');
      source.add(source.object('methods'), "'x.three': c");
      source.add(source.returnedObject('createApi'), 'things: c(ports)');
      source.addStatement("export * from './c.ts';");
    });
    expect(result).toContain("import type { B } from './b.ts';\nimport { c } from './c.ts';\n");
    expect(result).toContain('export const many: readonly B[] = [\n  a,\n  c,\n];');
    expect(result).toContain('export const none: readonly B[] = [\n  c,\n];');
    expect(result).toContain("export const oneLine = [a, 'b', c] as const;");
    expect(result).toContain("  'x.two': a,\n  'x.three': c,\n} satisfies Record<string, unknown>;");
    expect(result).toContain('    storage: a(ports),\n    things: c(ports),\n  };');
    expect(result.endsWith("}\nexport * from './c.ts';\n")).toBe(true);
  });

  it('adds before the last element, and adds two things in the order asked', () => {
    const result = editSource('registry.ts', registry, (source) => {
      source.add(source.array('oneLine'), 'c', 'before-last');
      source.add(source.array('many'), 'c');
      source.add(source.array('many'), 'd');
      source.add(source.object('methods'), "'x.zero': c", 'before-last');
    });
    expect(result).toContain("export const oneLine = [a, c, 'b'] as const;");
    expect(result).toContain('  a,\n  c,\n  d,\n];');
    expect(result).toContain("  'x.zero': c,\n  'x.two': a\n}");
  });

  it('changes a property of the object a call is given, and adds to an object inside it', () => {
    const result = editSource('registry.ts', registry, (source) => {
      const entity = source.object('entity');
      expect(source.textOf(source.property(entity, 'schemaVersion'))).toBe('1');
      source.replace(source.property(entity, 'schemaVersion'), '2');
      const upcasters = source.property(entity, 'upcasters');
      source.add(upcasters, '1: fromOne');
      expect(source.size(entity)).toBe(3);
      expect(() => source.add(source.property(entity, 'schemaVersion'), 'x')).toThrow('"1" is neither an array nor an object.');
    });
    expect(result).toContain("  schemaVersion: 2,\n  upcasters: {\n    1: fromOne,\n  },\n});");
  });

  it('reads the members of an interface with their comments, and the names of an object’s properties', () => {
    expect(readSource('registry.ts', registry, (source) => source.interfaceMembers('Ports'))).toEqual([
      { name: 'first', comment: '/** The first. */' },
      { name: 'second', comment: '// The second,\n  // on two lines.' },
    ]);
    expect(readSource('registry.ts', registry, (source) => source.propertyNames(source.object('methods')))).toEqual(["'x.one'", "'x.two'"]);
  });

  it('refuses to add what is already there, and says what it could not find', () => {
    expect(() => editSource('registry.ts', registry, (source) => source.add(source.array('many'), 'a'))).toThrow('registry.ts: It already has "a".');
    expect(() => editSource('registry.ts', registry, (source) => source.array('absent'))).toThrow('registry.ts: There is no top-level "const absent = …" here.');
    expect(() => editSource('registry.ts', registry, (source) => source.array('methods'))).toThrow('"methods" is not set to an array.');
    expect(() => editSource('registry.ts', registry, (source) => source.returnedObject('absent'))).toThrow('no top-level function "absent"');
    // The same import twice is one import.
    expect(editSource('registry.ts', registry, (source) => source.addImport("import { a } from './a.ts';"))).toBe(registry);
  });

  it('finds things by what they are, not by how the text looks', () => {
    const tricky = `// export const list = [wrong];\nconst text = 'export const list = [wrong]';\nexport const list = [text];\n`;
    expect(editSource('tricky.ts', tricky, (source) => source.add(source.array('list'), 'right'))).toBe(`// export const list = [wrong];\nconst text = 'export const list = [wrong]';\nexport const list = [text, right];\n`);
  });
});

describe('names', () => {
  it('gives every form of a name', () => {
    expect(namesOf('shopping-item')).toEqual({ kebab: 'shopping-item', camel: 'shoppingItem', pascal: 'ShoppingItem', snake: 'shopping_item', words: 'shopping item', title: 'Shopping item' });
    expect(namesOf('note').pascal).toBe('Note');
  });

  it('refuses a name that is not lower-case words joined by hyphens', () => {
    for (const bad of ['Note', 'shopping_item', '2fast', 'a--b', '-a', 'a-', '', 'a b']) expect(() => namesOf(bad)).toThrow('lower-case words joined by hyphens');
  });
});
