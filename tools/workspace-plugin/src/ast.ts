import {
  isArrayLiteralExpression,
  isAsExpression,
  isCallExpression,
  isFunctionDeclaration,
  isIdentifier,
  isImportDeclaration,
  isInterfaceDeclaration,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPropertyAssignment,
  isPropertySignatureDeclaration,
  isReturnStatement,
  isSatisfiesExpression,
  isVariableStatement,
  type ArrayLiteralExpression,
  type Expression,
  type Node,
  type ObjectLiteralExpression,
  type SourceFile,
} from 'typescript/ast';
import { API } from 'typescript/sync';

// The generators change shared files through this, and only through this. It parses a file
// with TypeScript's own parser, finds the place to change in the syntax tree, and changes the
// text at that node's position. Nothing is found by searching the text.

interface Change {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

type List = ArrayLiteralExpression | ObjectLiteralExpression;

/** A parsed file, and the changes asked of it so far. */
export interface Source {
  /** Adds an import statement after the imports that are there. */
  addImport(statement: string): void;
  /** Adds a statement at the end of the file. */
  addStatement(statement: string): void;
  /** The array that a top-level `const` is set to. */
  array(variable: string): ArrayLiteralExpression;
  /** The object that a top-level `const` is set to, or that is the first argument of the call it is set to. */
  object(variable: string): ObjectLiteralExpression;
  /** The object that a top-level function returns. */
  returnedObject(functionName: string): ObjectLiteralExpression;
  /** The value of one property of an object. */
  property(object: ObjectLiteralExpression, name: string): Expression;
  /** The names of an object's properties. */
  propertyNames(object: ObjectLiteralExpression): string[];
  /** Adds an element to an array or a property to an object, last or just before the last one. */
  add(list: Node, text: string, position?: 'last' | 'before-last'): void;
  /** How many elements an array has, or properties an object. */
  size(list: Node): number;
  /** Puts other text in a node's place. */
  replace(node: Node, text: string): void;
  /** The text of a node. */
  textOf(node: Node): string;
  /** The members of a top-level interface: each one's name, and the comment above it. */
  interfaceMembers(name: string): { name: string; comment: string }[];
  /** Gives every use of a name another name. */
  rename(from: string, to: string): void;
  /** What each import statement imports from: './a.ts', '@scope/core'. */
  importedModules(): string[];
}

/** Parses `text`, lets `change` ask for changes, and returns the changed text. `path` is used in error messages. */
export function editSource(path: string, text: string, change: (source: Source) => void): string {
  const api = new API();
  try {
    const parsed = api.createSourceFile(`/${path}`, text);
    try {
      const changes: Change[] = [];
      change(sourceOf(path, text, parsed.sourceFile, changes));
      return apply(text, changes);
    } finally {
      parsed.dispose();
    }
  } finally {
    api.close();
  }
}

/** Reads from a file without changing it. */
export function readSource<T>(path: string, text: string, read: (source: Source) => T): T {
  let result: T | undefined;
  editSource(path, text, (source) => {
    result = read(source);
  });
  return result as T;
}

function apply(text: string, changes: readonly Change[]): string {
  let result = text;
  // From the end backwards, so that earlier positions stay true. Changes at one position keep the order they were asked in.
  for (const { start, end, text: replacement } of changes.map((change, index) => ({ ...change, index })).toSorted((a, b) => b.start - a.start || b.index - a.index)) {
    result = result.slice(0, start) + replacement + result.slice(end);
  }
  return result;
}

/** What an expression is once `as`, `satisfies` and brackets around it are taken off. */
function unwrap(expression: Expression): Expression {
  let inner = expression;
  while (isSatisfiesExpression(inner) || isAsExpression(inner) || isParenthesizedExpression(inner)) inner = inner.expression;
  return inner;
}

const elementsOf = (list: List): readonly Node[] => (isArrayLiteralExpression(list) ? list.elements : list.properties);

function sourceOf(path: string, text: string, file: SourceFile, changes: Change[]): Source {
  const fail = (message: string): never => {
    throw new Error(`${path}: ${message}`);
  };
  const startOf = (node: Node): number => node.getStart(file);
  const textOf = (node: Node): string => text.slice(startOf(node), node.end);
  const indentAt = (position: number): string => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', position - 1) + 1))?.[0] ?? '';

  const listOf = (node: Node): List => (isArrayLiteralExpression(node) || isObjectLiteralExpression(node) ? node : fail(`"${textOf(node)}" is neither an array nor an object.`));

  const initializer = (variable: string): Expression => {
    for (const statement of file.statements) {
      if (!isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (textOf(declaration.name) === variable && declaration.initializer !== undefined) return unwrap(declaration.initializer);
      }
    }
    return fail(`There is no top-level "const ${variable} = …" here.`);
  };

  return {
    textOf,

    addImport(statement) {
      const imports = file.statements.filter(isImportDeclaration);
      if (imports.some((existing) => textOf(existing) === statement)) return;
      const last = imports.at(-1);
      if (last === undefined) changes.push({ start: 0, end: 0, text: `${statement}\n` });
      else changes.push({ start: last.end, end: last.end, text: `\n${statement}` });
    },

    addStatement(statement) {
      if (file.statements.some((existing) => textOf(existing) === statement)) fail(`It already has "${statement}".`);
      changes.push({ start: text.length, end: text.length, text: `${text.endsWith('\n') ? '' : '\n'}${statement}\n` });
    },

    array(variable) {
      const value = initializer(variable);
      return isArrayLiteralExpression(value) ? value : fail(`"${variable}" is not set to an array.`);
    },

    object(variable) {
      const value = initializer(variable);
      if (isObjectLiteralExpression(value)) return value;
      const argument = isCallExpression(value) ? value.arguments[0] : undefined;
      return argument !== undefined && isObjectLiteralExpression(argument) ? argument : fail(`"${variable}" is not set to an object, nor to a call that takes one.`);
    },

    returnedObject(functionName) {
      const declaration = file.statements.filter(isFunctionDeclaration).find((candidate) => candidate.name !== undefined && textOf(candidate.name) === functionName);
      const returned = declaration?.body?.statements.filter(isReturnStatement).at(-1)?.expression;
      const value = returned === undefined ? undefined : unwrap(returned);
      return value !== undefined && isObjectLiteralExpression(value) ? value : fail(`There is no top-level function "${functionName}" that returns an object here.`);
    },

    property(object, name) {
      const found = object.properties.filter(isPropertyAssignment).find((candidate) => textOf(candidate.name) === name);
      return found === undefined ? fail(`The object has no property "${name}".`) : found.initializer;
    },

    propertyNames: (object) => object.properties.map((property) => ('name' in property && property.name !== undefined ? textOf(property.name) : '')),

    size: (list) => elementsOf(listOf(list)).length,

    add(node, addition, position = 'last') {
      const list = listOf(node);
      const elements = elementsOf(list);
      if (elements.some((element) => textOf(element) === addition)) fail(`It already has "${addition}".`);
      const open = startOf(list) + 1;
      const close = list.end - 1;
      const last = elements.at(-1);
      if (last === undefined) {
        const indent = indentAt(startOf(list));
        changes.push({ start: open, end: close, text: `\n${indent}  ${addition},\n${indent}` });
        return;
      }
      const onOneLine = !text.slice(open, close).includes('\n');
      const indent = indentAt(startOf(last));
      if (position === 'before-last') {
        changes.push({ start: startOf(last), end: startOf(last), text: onOneLine ? `${addition}, ` : `${addition},\n${indent}` });
        return;
      }
      // Whatever follows the last element up to the closing bracket: a comma or not, then space.
      const comma = /^\s*,/.exec(text.slice(last.end, close))?.[0].length ?? 0;
      const at = last.end + comma;
      if (onOneLine) changes.push({ start: at, end: at, text: comma > 0 ? ` ${addition},` : `, ${addition}` });
      else changes.push({ start: at, end: at, text: comma > 0 ? `\n${indent}${addition},` : `,\n${indent}${addition},` });
    },

    replace(node, replacement) {
      changes.push({ start: startOf(node), end: node.end, text: replacement });
    },

    rename(from, to) {
      const visit = (node: Node): void => {
        if (isIdentifier(node) && textOf(node) === from) changes.push({ start: startOf(node), end: node.end, text: to });
        node.forEachChild(visit);
      };
      visit(file);
    },

    importedModules: () => file.statements.filter(isImportDeclaration).map((statement) => textOf(statement.moduleSpecifier).slice(1, -1)),

    interfaceMembers(name) {
      const declaration = file.statements.filter(isInterfaceDeclaration).find((candidate) => textOf(candidate.name) === name);
      if (declaration === undefined) return fail(`There is no top-level interface "${name}" here.`);
      // What stands between the end of the member before and the start of this one is its comment.
      return declaration.members.filter(isPropertySignatureDeclaration).map((member) => ({ name: textOf(member.name), comment: text.slice(member.pos, startOf(member)).trim() }));
    },
  };
}
