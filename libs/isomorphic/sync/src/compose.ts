import { memoryFiles, pack, unpack } from './archive.ts';
import type { Change } from './change.ts';
import { noEncoding, type Codec } from './codec.ts';
import type { BlobRef } from './entity.ts';
import { SyncError } from './errors.ts';
import { assertId, batchName, batchRange, deviceFile, FORMAT, only, readBatch, readSpaceFile, remoteBatches, remoteBlobs, remoteDevices, spaceFile, toBytes, writeBatch, type RemoteFiles } from './files.ts';
import { fold, type FoldResult } from './fold.ts';
import type { ImmutableStore } from './immutable-store.ts';
import { hlcOrder } from './order.ts';
import { reduceRecord } from './reduce.ts';
import { replicate } from './replicate.ts';
import type { Space, SpaceTransaction } from './space.ts';

const BATCH = 500;

export interface TransferOptions {
  /** Stops at the next safe point. What was done stays done, and running again carries on. */
  readonly signal?: AbortSignal | undefined;
}

export interface TransferResult {
  readonly changes: { readonly uploaded: number; readonly downloaded: number };
  readonly blobs: { readonly uploaded: number; readonly downloaded: number };
  /** Blobs that records refer to but that could not be copied, because the side copied from doesn't hold them. */
  readonly missingBlobs: readonly string[];
  /** Files on the other side that are not well-formed batches of changes for this space. They are tried again next time. */
  readonly rejectedFiles: readonly string[];
  /** Blobs whose content did not match their hash. Not stored. */
  readonly rejectedBlobs: readonly string[];
  /** Changes written by a newer version of the app. They are kept, and applied once this app is updated. */
  readonly held: number;
  /** False when the signal stopped the run early. */
  readonly complete: boolean;
}

interface Tally {
  uploadedChanges: number;
  downloadedChanges: number;
  uploadedBlobs: number;
  downloadedBlobs: number;
  missingBlobs: string[];
  rejectedFiles: string[];
  rejectedBlobs: string[];
  held: number;
  complete: boolean;
}

const newTally = (): Tally => ({ uploadedChanges: 0, downloadedChanges: 0, uploadedBlobs: 0, downloadedBlobs: 0, missingBlobs: [], rejectedFiles: [], rejectedBlobs: [], held: 0, complete: true });

const report = (tally: Tally): TransferResult => ({
  changes: { uploaded: tally.uploadedChanges, downloaded: tally.downloadedChanges },
  blobs: { uploaded: tally.uploadedBlobs, downloaded: tally.downloadedBlobs },
  missingBlobs: [...new Set(tally.missingBlobs)],
  rejectedFiles: tally.rejectedFiles,
  rejectedBlobs: tally.rejectedBlobs,
  held: tally.held,
  complete: tally.complete,
});

/** One side of a transfer, once both sides have agreed on what the space is. */
interface Link {
  readonly space: Space;
  readonly remote: RemoteFiles;
  /** The remote's own ID. */
  readonly id: string;
  readonly codec: Codec;
  /** Whether to remember progress against this remote. Not for a one-off file. */
  readonly track: boolean;
  readonly signal: AbortSignal | undefined;
  readonly tally: Tally;
}

const stopped = (link: Link): boolean => {
  if (link.signal?.aborted === true) link.tally.complete = false;
  return !link.tally.complete;
};

/**
 * Checks that this device and the remote mean the same space, ordered and encoded the same
 * way, before anything is copied. With `create`, an empty remote is set up for the space.
 */
async function connect(space: Space, remote: RemoteFiles, options: TransferOptions & { create: boolean; track: boolean }): Promise<Link> {
  const { spaceId, deviceId } = space.device;
  assertId(spaceId, 'space');
  assertId(deviceId, 'device');
  const order = space.order ?? hlcOrder;
  const codec = space.codec ?? noEncoding;

  // A one-off file leaves no trace on the device, so an export works even when the data can only be read.
  if (options.track) {
    await space.device.transaction(async (tx) => {
      const stored = await tx.getState('order');
      if (stored === null) await tx.setState('order', order.name);
      else if (stored !== order.name) throw new SyncError('order-mismatch', `This device's data is ordered by "${stored}", but the app is set to "${order.name}".`);
    });
  }

  let bytes = await remote.get(spaceFile(spaceId));
  if (bytes === null) {
    if (!options.create) throw new SyncError('nothing-there', 'There is no data for this space there.');
    await remote.createIfAbsent(spaceFile(spaceId), toBytes({ format: FORMAT, space: spaceId, remote: space.ids.next(), order: order.name, encoding: codec.name }));
    // Read it back: another device may have created it first, and then its version stands.
    bytes = await remote.get(spaceFile(spaceId));
    if (bytes === null) throw new SyncError('nothing-there', 'The remote did not keep the file that describes the space.');
  }
  const described = readSpaceFile(bytes);
  if (described.space !== spaceId) throw new SyncError('space-mismatch', 'That is a different space.');
  if (described.order !== order.name) throw new SyncError('order-mismatch', `The other side orders changes by "${described.order}", and this device by "${order.name}".`);
  if (described.encoding !== codec.name) throw new SyncError('encoding-mismatch', `The other side is encoded with "${described.encoding}", and this device with "${codec.name}".`);
  return { space, remote, id: described.remote, codec, track: options.track, signal: options.signal, tally: newTally() };
}

const verifyBlob =
  (space: Space) =>
  async (hash: string, bytes: Uint8Array): Promise<boolean> =>
    (await space.hasher.sha256(bytes)) === hash;

/** The blobs that the records touched by these changes now refer to. */
async function blobsOf(space: Space, tx: SpaceTransaction, changes: Iterable<Change>): Promise<BlobRef[]> {
  const definitions = new Map(space.definitions.filter((definition) => definition.blobsOf !== undefined).map((definition) => [definition.name, definition]));
  const records = new Map<string, Change>();
  for (const change of changes) if (definitions.has(change.entity)) records.set(JSON.stringify([change.entity, change.entityId]), change);
  const refs: BlobRef[] = [];
  for (const { entity, entityId } of records.values()) {
    const definition = definitions.get(entity)!;
    const { record } = reduceRecord(definition, await tx.history(entity, entityId), space);
    if (record !== null) refs.push(...definition.blobsOf!(record as never));
  }
  return refs;
}

// ---- Device to remote ---------------------------------------------------------------------------

/** The changes the remote lacks, as the batches this device would write: an immutable store to replicate from. */
function pendingBatches(link: Link, start: number): ImmutableStore<string, Uint8Array> {
  const { device } = link.space;
  const read = (after: number, limit: number) => device.transaction((tx) => tx.pending(link.id, after, limit));
  return {
    async *list(after) {
      let position = after === undefined ? start : Number(after);
      for (;;) {
        const batch = await read(position, BATCH);
        const first = batch[0];
        const last = batch.at(-1);
        if (first === undefined || last === undefined) return;
        position = last.position;
        // The name fixes the content, so writing the same batch twice is harmless.
        yield { key: batchName(first.position, last.position), cursor: String(position) };
      }
    },
    async get(name) {
      const { first, last } = batchRange(name);
      const batch = (await read(first - 1, BATCH)).filter(({ position }) => position <= last);
      return batch.length === 0 ? null : writeBatch(device.spaceId, device.deviceId, batch.map(({ change }) => change));
    },
    putIfAbsent: () => Promise.reject(new SyncError('invalid-setup', 'Batches are only read from here.')),
  };
}

/** Copies to the remote what it lacks: first the blobs, then the changes that refer to them. */
async function upload(link: Link, blobs: 'referenced' | 'all'): Promise<void> {
  const { space, tally } = link;
  const { device } = space;
  await link.remote.createIfAbsent(deviceFile(device.spaceId, device.deviceId), toBytes({ format: FORMAT }));
  const key = `uploaded:${link.id}`;
  const start = link.track ? Number((await device.transaction((tx) => tx.getState(key))) ?? 0) : 0;

  // Blobs first: a change must never reach the remote before a blob it refers to.
  const hashes = await device.transaction(async (tx) => {
    const pending: Change[] = [];
    for (let after = start; ; ) {
      const page = await tx.pending(link.id, after, BATCH);
      pending.push(...page.map(({ change }) => change));
      const last = page.at(-1);
      if (last === undefined) break;
      after = last.position;
    }
    return (await blobsOf(space, tx, pending)).map((blob) => blob.hash);
  });
  const there = remoteBlobs(link.remote, link.codec, device.spaceId);
  const sent = await replicate({ from: blobs === 'all' ? space.blobs : only(space.blobs, hashes), to: there, verify: verifyBlob(space), signal: link.signal });
  tally.uploadedBlobs += sent.copied.length;
  tally.rejectedBlobs.push(...sent.rejected);
  // A referenced blob that this device doesn't hold is only a problem if the remote lacks it too.
  for (const hash of hashes) if (!(await space.blobs.has(hash)) && !(await there.has(hash))) tally.missingBlobs.push(hash);
  if (!sent.complete || stopped(link)) return void (tally.complete = false);

  const batches = remoteBatches(link.remote, link.codec, device.spaceId, device.deviceId);
  const result = await replicate({ from: pendingBatches(link, start), to: batches, signal: link.signal });
  for (const name of result.copied) tally.uploadedChanges += batchRange(name).last - batchRange(name).first + 1;
  if (link.track && result.cursor !== undefined) await device.transaction((tx) => tx.setState(key, result.cursor!));
  if (!result.complete) tally.complete = false;
}

// ---- Remote to device ---------------------------------------------------------------------------

/** Copies from the remote the changes this device lacks, and folds them into the view. */
async function download(link: Link): Promise<Change[]> {
  const { space, tally } = link;
  const { device } = space;
  const fresh: Change[] = [];

  for (const other of await remoteDevices(link.remote, device.spaceId)) {
    if (other === device.deviceId || stopped(link)) continue;
    const applied = (name: string): string => `applied:${link.id}:${other}/${name}`;
    const cursorKey = `cursor:${link.id}:${other}`;
    /** This device's log and view, as the store that batches are replicated to. */
    const here: ImmutableStore<string, Uint8Array> = {
      // Nothing is ever replicated from here.
      async *list() {},
      get: () => Promise.resolve(null),
      has: async (name) => link.track && (await device.transaction((tx) => tx.getState(applied(name)))) !== null,
      // The changes, the view and the note that this file is done are saved together or not at all.
      putIfAbsent: (name, bytes) =>
        device.transaction(async (tx) => {
          const added = await tx.append(readBatch(bytes, device.spaceId) ?? [], link.track ? link.id : undefined);
          const folded = await fold({ changes: added, definitions: space.definitions, target: tx, order: space.order, deletes: space.deletes });
          if (link.track) await tx.setState(applied(name), '1');
          fresh.push(...added);
          tally.held += folded.held;
          return 'created' as const;
        }),
    };
    const result = await replicate({
      from: remoteBatches(link.remote, link.codec, device.spaceId, other),
      to: here,
      verify: (_name, bytes) => Promise.resolve(readBatch(bytes, device.spaceId) !== undefined),
      after: link.track ? ((await device.transaction((tx) => tx.getState(cursorKey))) ?? undefined) : undefined,
      signal: link.signal,
    });
    tally.rejectedFiles.push(...result.rejected.map((name) => `${other}/${name}`));
    // Only an optimisation: without it the next run lists this device's files again and skips them.
    if (link.track && result.cursor !== undefined) await device.transaction((tx) => tx.setState(cursorKey, result.cursor!));
    if (!result.complete) tally.complete = false;
  }
  tally.downloadedChanges += fresh.length;
  return fresh;
}

/** Copies blobs from the remote to this device, checking each against its hash. */
async function downloadBlobs(link: Link, hashes: Iterable<string> | 'all'): Promise<void> {
  const there = remoteBlobs(link.remote, link.codec, link.space.device.spaceId);
  const result = await replicate({ from: hashes === 'all' ? there : only(there, hashes), to: link.space.blobs, verify: verifyBlob(link.space), signal: link.signal });
  link.tally.downloadedBlobs += result.copied.length;
  link.tally.rejectedBlobs.push(...result.rejected);
  link.tally.missingBlobs.push(...result.missing);
  if (!result.complete) link.tally.complete = false;
}

/** The blobs of the records these changes touched that the app wants on this device now. */
async function wanted(space: Space, changes: readonly Change[]): Promise<string[]> {
  const wants = space.wantsBlob;
  if (wants === undefined || changes.length === 0) return [];
  const refs = await space.device.transaction((tx) => blobsOf(space, tx, changes));
  return refs.filter((blob) => wants(blob)).map((blob) => blob.hash);
}

// ---- The operations apps call -------------------------------------------------------------------

/**
 * Brings this device and a remote up to date with each other. Downloads what the device
 * lacks and folds it into the view, then uploads what the remote lacks. Safe to run at any
 * time, to stop, and to run again after a failure.
 */
export async function sync(space: Space, remote: RemoteFiles, options: TransferOptions = {}): Promise<TransferResult> {
  const link = await connect(space, remote, { ...options, create: true, track: true });
  const fresh = await download(link);
  if (!stopped(link)) await upload(link, 'referenced');
  if (!stopped(link)) await downloadBlobs(link, await wanted(space, fresh));
  return report(link.tally);
}

/** Copies to the remote every change and every blob this device holds that the remote lacks. */
export async function backup(space: Space, remote: RemoteFiles, options: TransferOptions = {}): Promise<TransferResult> {
  const link = await connect(space, remote, { ...options, create: true, track: true });
  await upload(link, 'all');
  return report(link.tally);
}

/**
 * Empties and refills the view from this device's log. The log is the source of truth, so
 * this is always safe, and gives the same view as the one built change by change.
 */
export function rebuildView(space: Space): Promise<FoldResult> {
  return space.device.transaction(async (tx) => {
    await tx.clearView();
    const result = await fold({ changes: tx.changes(), definitions: space.definitions, target: tx, order: space.order, deletes: space.deletes });
    await tx.setState('view', viewSignature(space));
    return result;
  });
}

const viewSignature = (space: Space): string => JSON.stringify([(space.order ?? hlcOrder).name, ...space.definitions.map((definition) => [definition.name, definition.schemaVersion]).toSorted()]);

/**
 * Rebuilds the view if the app's entities have changed since it was built: a new entity, or a
 * new schema version. That is when changes held for a newer app become readable. Call it when
 * the app starts, after migrations. After changing a merge or delete policy, call `rebuildView`.
 */
export async function refreshView(space: Space): Promise<FoldResult | undefined> {
  const built = await space.device.transaction((tx) => tx.getState('view'));
  return built === viewSignature(space) ? undefined : rebuildView(space);
}

/** Copies from the remote every change this device lacks, then rebuilds the view. For a new or emptied device. */
export async function restore(space: Space, remote: RemoteFiles, options: TransferOptions = {}): Promise<TransferResult> {
  const link = await connect(space, remote, { ...options, create: false, track: true });
  await download(link);
  if (stopped(link)) return report(link.tally);
  const rebuilt = await rebuildView(space);
  link.tally.held = rebuilt.held;
  if (space.wantsBlob !== undefined) {
    const all = await space.device.transaction(async (tx) => {
      const changes: Change[] = [];
      for await (const change of tx.changes()) changes.push(change);
      return changes;
    });
    await downloadBlobs(link, await wanted(space, all));
  }
  return report(link.tally);
}

/** Everything this device holds for the space, changes and blobs, as the bytes of one file. */
export async function exportSpace(space: Space, options: TransferOptions = {}): Promise<Uint8Array> {
  const file = memoryFiles();
  const link = await connect(space, file, { ...options, create: true, track: false });
  await upload(link, 'all');
  if (stopped(link)) throw new SyncError('nothing-there', 'The export was stopped before it finished.');
  return pack(file.files);
}

/** The space an export file holds. The app opens that space's storage before it imports. */
export function exportedSpace(file: Uint8Array): string {
  for (const [path, bytes] of unpack(file).files) if (path.endsWith('/space.json') && path.split('/').length === 2) return readSpaceFile(bytes).space;
  throw new SyncError('unsupported-format', 'This export file does not say which space it holds.');
}

/**
 * Adds an export file's changes and blobs to this device and rebuilds the view. The device
 * keeps its own ID: a file never carries one device's identity to another.
 */
export async function importSpace(space: Space, file: Uint8Array, options: TransferOptions = {}): Promise<TransferResult> {
  const link = await connect(space, unpack(file), { ...options, create: false, track: false });
  await download(link);
  if (!stopped(link)) await downloadBlobs(link, 'all');
  if (stopped(link)) return report(link.tally);
  link.tally.held = (await rebuildView(space)).held;
  return report(link.tally);
}

/**
 * Moves a space to another remote. Everything this device holds is copied to the new one.
 * With `from`, the device first takes what it lacks from the old remote, and blobs it doesn't
 * hold are copied straight across.
 */
export async function changeRemote(space: Space, remotes: { readonly from?: RemoteFiles | undefined; readonly to: RemoteFiles }, options: TransferOptions = {}): Promise<TransferResult> {
  const to = await connect(space, remotes.to, { ...options, create: true, track: true });
  if (remotes.from !== undefined) {
    const from = await connect(space, remotes.from, { ...options, create: false, track: true });
    await download({ ...from, tally: to.tally });
    if (stopped(to)) return report(to.tally);
    const { spaceId } = space.device;
    const across = await replicate({ from: remoteBlobs(remotes.from, from.codec, spaceId), to: remoteBlobs(remotes.to, to.codec, spaceId), verify: verifyBlob(space), signal: options.signal });
    to.tally.uploadedBlobs += across.copied.length;
    to.tally.rejectedBlobs.push(...across.rejected);
    if (!across.complete) to.tally.complete = false;
  }
  if (!stopped(to)) await upload(to, 'all');
  return report(to.tally);
}

/** Downloads one blob on demand. Returns whether the device now holds it. */
export async function fetchBlob(space: Space, remote: RemoteFiles, hash: string, options: TransferOptions = {}): Promise<boolean> {
  if (await space.blobs.has(hash)) return true;
  const link = await connect(space, remote, { ...options, create: false, track: false });
  await downloadBlobs(link, [hash]);
  return space.blobs.has(hash);
}

/**
 * Frees a blob's space on this device, but only once the remote is seen to hold it. Returns
 * "kept" when it doesn't, and the blob stays.
 */
export async function evictBlob(space: Space, remote: RemoteFiles, hash: string): Promise<'evicted' | 'kept'> {
  const link = await connect(space, remote, { create: false, track: false });
  const there = remoteBlobs(remote, link.codec, space.device.spaceId);
  // Fetch and check it, not just list it: "safely on the remote" means it can be got back intact.
  const stored = (await there.has(hash)) ? await there.get(hash) : null;
  if (stored === null || (await space.hasher.sha256(stored)) !== hash) return 'kept';
  await space.blobs.delete(hash);
  return 'evicted';
}
