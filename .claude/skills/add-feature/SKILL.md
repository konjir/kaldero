---
name: add-feature
description: Add a new kind of record to the app, with its storage, sync, API and screen. Use when asked to add a feature, an entity, a model, a list or a screen that stores data.
---

# Add a feature

1. Choose a singular kebab-case name (`note`, `shopping-list`) and its fields. Field types are `string`, `number` and `boolean`. Pass `--plural` when the plural isn't the name plus "s".

2. See what will be made, then make it:

   ```sh
   bunx nx g @konjir/workspace-plugin:feature --name=note --fields=title:string,pinned:boolean --dry-run
   bunx nx g @konjir/workspace-plugin:feature --name=note --fields=title:string,pinned:boolean
   ```

   In a workspace with more than one app, add `--app=<app>` to say which one it is for. `docs/generators.md` lists every option and every file this makes or changes.

3. Run `bun run check` before changing anything. It passes as generated.

4. Now make it the feature that was asked for. Edit only what the generator made:

   | To change | Edit |
   | --- | --- |
   | Field rules (lengths, optional fields, defaults) | `libs/isomorphic/starter-core/src/features/<name>/<name>.ts` |
   | How two devices' edits to one field combine | `merge` in the same file; test it with `mergePolicyContract` from contracts |
   | What the feature can do | `libs/isomorphic/starter-core/src/features/<name>/<name>-module.ts`. A method is one `method({ description, input, run })` there, and nothing else needs to change for it to be callable from the UI and the command line. |
   | Columns and indexes | `libs/isomorphic/starter-storage/src/tables/<name>.ts` and its migration, only while it has not shipped |
   | The screen | `libs/browser/starter-ui/src/lib/screens/<Plural>.svelte` |
   | The tests | `libs/isomorphic/starter-memory/test/features/<name>.test.ts` |

   Nothing needs writing for sync: the entity definition is all the engine uses.

5. Run `bun run check` again. Fix what fails in your own code. Do not weaken a lint rule or a contract test.

If the feature has already shipped and its fields must change, use the `change-schema` skill instead of editing the migration.
