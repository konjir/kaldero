/** One name in every form the generated code needs. */
export interface Names {
  /** `shopping-item`: files, folders, routes and the name the sync engine knows the entity by. */
  readonly kebab: string;
  /** `shoppingItem` */
  readonly camel: string;
  /** `ShoppingItem` */
  readonly pascal: string;
  /** `shopping_item`: tables and columns. */
  readonly snake: string;
  /** `shopping item` */
  readonly words: string;
  /** `Shopping item` */
  readonly title: string;
}

const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** Checks that a name is lower-case words joined by hyphens, and gives its other forms. */
export function namesOf(kebab: string, what = 'name'): Names {
  if (!KEBAB.test(kebab)) throw new Error(`The ${what} "${kebab}" must be lower-case words joined by hyphens, such as "shopping-item".`);
  const parts = kebab.split('-');
  const pascal = parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('');
  const words = parts.join(' ');
  return { kebab, camel: pascal.charAt(0).toLowerCase() + pascal.slice(1), pascal, snake: parts.join('_'), words, title: words.charAt(0).toUpperCase() + words.slice(1) };
}
