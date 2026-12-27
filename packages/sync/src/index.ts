// Generic replication and merge engine. Knows no entities and no providers.
export { memoryFiles, pack, unpack, type MemoryFiles } from './archive.ts';
export type { Change, ChangeOperation, HlcTimestamp } from './change.ts';
export { encryptionCodec, generateEncryptionKey, noEncoding, type Codec, type EncryptionKey } from './codec.ts';
export { backup, changeRemote, evictBlob, exportedSpace, exportSpace, fetchBlob, importSpace, rebuildView, refreshView, restore, sync, type TransferOptions, type TransferResult } from './compose.ts';
export { defineEntity, deletesAreFinal, restoreOnLaterEdit, type AnyEntityDefinition, type BlobRef, type DeletePolicy, type EntityDefinition, type MergePolicy } from './entity.ts';
export { SyncError, type SyncErrorCode } from './errors.ts';
export { isChange, only, remoteBatches, remoteBlobs, remoteDevices, remoteSpaces, type RemoteFiles, type RemoteItems } from './files.ts';
export { assertDefinitions, fold, type FoldOptions, type FoldResult, type FoldTarget } from './fold.ts';
export { createHlc, formatHlc, isHlcTimestamp, type Hlc } from './hlc.ts';
export type { Cursor, ImmutableStore, Listed } from './immutable-store.ts';
export { hlcOrder, type ChangeOrder } from './order.ts';
export { reduceRecord, type Reduced, type ReduceOptions } from './reduce.ts';
export { replicate, type ReplicateOptions, type ReplicationResult } from './replicate.ts';
export type { LocalBlobs, PendingChange, Space, SpaceStorage, SpaceTransaction } from './space.ts';
export { assertUpcasters, missingUpcasters, upcast, type Upcaster, type Upcasters, type Versioned } from './upcast.ts';
export { blobStatus, patch, put, putBlob, remove } from './write.ts';
