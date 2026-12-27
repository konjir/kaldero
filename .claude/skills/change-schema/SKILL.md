---
name: change-schema
description: Change the fields of a record that already exists, safely for data on every device. Use when asked to add, rename, remove or retype a field, or to change a table, an index or the database schema.
---

# Change the schema

A record's fields live in three places that must change together: the entity's schema in `core`, the changes already written on every device (which never change), and the SQLite table. Old devices keep syncing with new ones throughout.

1. Make the next migration for the entity:

   ```sh
   bunx nx g @starter/workspace-plugin:migration --entity=note --name=add-color
   ```

   This raises the entity's `schemaVersion`, and adds a migration, an upcaster from the old version and a test. Run `bun run check`: it passes as generated, and changes nothing yet.

2. Change the entity's schema: `packages/core/src/features/<entity>/<entity>.ts`. Give a new field a default in the schema (`z.string().default('')`), so that records written before it still parse.

3. Write the upcaster: `packages/core/src/features/<entity>/upcast-<from>-to-<to>.ts`. It turns the fields of one old change into the new shape. It sees only the fields that change set, so rename or reshape what is there and add nothing that is absent. It must be pure.

4. Change the table: `packages/storage-sqlite/src/app/tables/<entity>.ts`, and write the SQL for it in the new migration's `up`. The view is rebuilt from the change log after a schema version changes, so the migration only has to get the table's shape right, not move data.

5. Extend the generated test, `packages/adapters-memory/test/features/<entity>-schema-v<to>.test.ts`, with what the old change should become. Then update the API, its argument checks and the screen for the new field.

6. Run `bun run check`.

Rules that keep data safe:

- Never edit a migration or an upcaster that has shipped, and never reorder them. Add a new one.
- Never lower a `schemaVersion`.
- A device running an older app holds changes it can't read yet and applies them after it updates. Don't work around that.
