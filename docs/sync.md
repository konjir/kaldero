# Sync

Devices sync by reading and writing plain files in a place they can all reach: a folder, a cloud drive, an export file. There is no server and nothing to deploy. The engine is `libs/isomorphic/sync`. It contains no entity names and no provider names; an app describes its entities and hands over its adapters.

## What is synced

**Change records**, never the SQLite file and never SQL. Each edit a person makes is logged as one change:

```ts
interface Change {
  id: string;             // unique for ever
  deviceId: string;       // the device that made it
  timestamp: HlcTimestamp;
  schemaVersion: number;  // of the entity, when the change was written
  entity: string;
  entityId: string;
  operation: 'put' | 'delete';
  fields: Record<string, unknown>;  // only the fields this edit set
}
```

Changes are immutable. A device's log only grows, and the tables that screens read are a view computed from it.

On a remote, a space looks like this:

```
<space>/space.json                              what the space is, and how it orders and encodes
<space>/devices/<device>.json                   one per device that has written here
<space>/changes/<device>/<first>-<last>.json    a batch of changes, written by that device
<space>/blobs/<first two of hash>/<hash>        a blob
```

Each device writes only its own files and never overwrites or deletes one. So two devices can't conflict at the file level, a remote needs no locking or transactions, and "list, read, create if absent" is everything a remote has to do.

## How it works

Three layers, each built from the one before.

**1. Replicate** copies what one store lacks from another. Since items never change, that is all of replication: there is nothing to merge. It is safe to stop, to repeat and to run from both ends at once, and it resumes from a cursor without listing what it has already settled.

**2. Fold** turns changes into current state. For each record the new changes touch, it reads that record's whole history from the log, drops duplicates, brings each change up to the current schema version, sorts them into one total order, and merges them field by field. Because a record is always computed from its full history, folding the same changes twice, or in a different order, gives the same record.

**3. The composed operations** are what an app calls:

| Operation | What it does |
| --- | --- |
| `sync(space, remote)` | Downloads what the device lacks and folds it in, then uploads what the remote lacks |
| `backup(space, remote)` | Uploads only |
| `restore(space, remote)` | Downloads everything and rebuilds the view. For a new or emptied device. |
| `exportSpace(space)` / `importSpace(space, file)` | The same, with a single file as the other side |
| `changeRemote(space, { from, to })` | Moves a space to another remote |
| `rebuildView(space)` | Empties the view and folds the whole local log into it |
| `refreshView(space)` | Rebuilds only if the app's entities or their schema versions have changed. Run at start, after migrations. |
| `fetchBlob` / `evictBlob` | Downloads one blob on demand; frees one, only once the remote is seen to hold it |

Records are written with `put`, `patch` and `remove`, and blobs with `putBlob`. A write logs the change and updates the view in one transaction.

Every operation takes an `AbortSignal`, stops at the next safe point, and can be run again after any failure. None of them can lose local data. Each returns counts of what moved and lists of what it had to leave: files that weren't well-formed, blobs whose content didn't match their hash, and changes held for a newer app.

## What is fixed

These hold for every app, and the engine's tests check them with simulated devices, random edits, random delivery order, duplicates, wrong clocks, mixed schema versions and a crash between any two steps:

- Every device that holds the same changes computes the same records.
- `rebuildView` gives the same view as the one built change by change.
- A blob is uploaded before any change that refers to it.
- Applied changes and sync progress are saved in one transaction.
- A delete is a tombstone that stays in the log for good.
- An app that meets changes from a newer schema version holds them, without dropping them, and applies them once it is updated.

## What an app passes in

A `Space`: the device's storage for one space, its entity definitions, its blob store, and a hasher, a clock and an ID generator. The device a shell starts builds it from the platform's storage and the app's schema (`schema` in `starter-storage`), so most apps never construct one by hand: `device.sessions.current().space`.

An entity definition is all the engine learns about an entity. The `feature` generator writes one:

```ts
export const noteDefinition = defineEntity({
  name: 'note',
  schemaVersion: 1,
  keyOf: (record: Note) => record.id,
  parse: (input): Note => stored.parse(input),
  upcasters: {},
});
```

The app also decides **when** to sync and **with what remote**: the engine has no timers and no network code. Call `sync` when the app starts, after a write, on a button, or on whatever schedule suits it.

## The six variation points

Each has a default, so a space that sets none of them still syncs correctly.

| Point | Default | How to change it | What must hold |
| --- | --- | --- | --- |
| **Ordering** | Hybrid logical clock, then device ID, then change ID | `order` on the space | A total order, the same on every device. Its name is stored with the space, and devices that disagree refuse to sync. |
| **Merge**, per field | The latest value wins | `merge` on the entity definition | A pure function. Changes reach it in the total order, so every device gets the same result. `mergePolicyContract` in `contracts` tests yours. |
| **Deletes** | Final. A delete beats every edit to the record, whenever it was made. | `deletes` on the space: `restoreOnLaterEdit`, or your own policy | An edit ordered before a delete can never bring the record back, however late it arrives. |
| **Scope** | One personal space | Open more spaces through the sessions port | Each space has its own database and blob store. Nothing crosses. |
| **Partial sync** | Every change; blobs on demand | `wantsBlob` on the space | A skipped or evicted blob reports "not downloaded". A blob is never evicted unless the remote holds it. |
| **Encoding** | None | `codec` on the space. `encryptionCodec(key)` is included: AES-256-GCM through Web Crypto. | Applied just before upload and reversed just after download, so hashes are of the decoded content. The codec's name is stored with the space. The app creates, keeps and shares the key. |

Two things to know about the defaults:

- **Clocks.** The hybrid clock makes a change made after seeing another sort after it, even on a device whose clock is behind. But a device whose clock is far ahead wins "latest wins" until real time catches up. The engine promises that devices agree, not that the result is fair.
- **Deletes.** Once a record is deleted on one device, it is deleted on all of them, and nothing that arrives later brings it back. Saving it again fails with the code `deleted`; make a new record under a new ID. The other policy included, `restoreOnLaterEdit`, lets an edit ordered after the delete restore the record. That includes an edit made later on a device that had not yet seen the delete, because nothing in a change says what its author had seen. Every device of a space must use the same policy, and after changing it each one calls `rebuildView`.

With encryption, a remote still sees file names, sizes and times, and a blob's name is the hash of its unencrypted content.

## Changing an entity's fields

Changes already written are history and never change. When an entity's fields change, its `schemaVersion` goes up and an **upcaster** says how to read a change written at the old version. The `migration` generator makes all the parts; the `change-schema` skill walks through them.

An upcaster sees only the fields one change set, often a single field. It renames or reshapes what is there and adds nothing that is absent: a value added there would overwrite newer edits. A new field gets its starting value from a default in the schema.

## Not built yet

**Snapshots.** A new device reads every change ever made. That is correct and simple, and slow for a long history. A snapshot would be one more immutable file per space: the folded records as of a set of positions, one per device, so that a new device loads it and replicates only what came after. It doesn't replace the log: tombstones and the changes after the snapshot are still needed. Nothing in the file layout prevents adding it.

**The app's own server.** `apps/server/starter` is a remote already. Its `remote` module keeps files for each person who signs in, and `serverRemoteStore(api.remote)` in `adapters-standard` is the `RemoteStore` a device gives to `sync`. It passes the contract, over HTTP. What it lacks is a limit on how much one person may keep.

**Cloud remotes.** A remote is three functions: list by prefix, get, create if absent. Suggested order:

1. **Dropbox.** An app folder per person and a simple API.
2. **Google Drive** and **OneDrive.** Note that Google's hidden app-data folder can't be shared between users, so an app that will ever share a space must use ordinary files there.
3. **S3-compatible storage** needs a small service to sign URLs, since keys can't ship in a client. That service is the first piece of backend this design would require.

Write each as an adapter for the `RemoteStore` port (`adapter` generator, `--port=remote-store`); the contract suite then says whether it is right. Browsers need the provider to allow cross-origin requests from the app's origin, and the page's Content Security Policy must list the provider under `connect-src` (`connect` in the UI's Vite preset).

**Sharing a space with another person.** The engine already keeps spaces apart and lets several devices write to one. Sharing adds what it doesn't have: inviting someone, giving them the key if the space is encrypted, and removing them again, which means a new key and a new place for the data, since a remote can't make someone forget what they have read. There is no per-record permission in this design: whoever can write to a space's files can change anything in it.
