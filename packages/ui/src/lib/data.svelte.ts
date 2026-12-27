/**
 * Goes up whenever the data may have changed underneath the screens, such as after an import.
 * A screen that reads `data.version` in an effect loads again when it does.
 */
export const data = $state({ version: 0 });

export function dataChanged(): void {
  data.version += 1;
}
