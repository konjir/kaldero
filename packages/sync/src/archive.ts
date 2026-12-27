import { SyncError } from './errors.ts';
import type { RemoteFiles } from './files.ts';

/** Files held in memory. Stands in for a remote when the other side is a single export file. */
export interface MemoryFiles extends RemoteFiles {
  readonly files: ReadonlyMap<string, Uint8Array>;
}

export function memoryFiles(initial: Iterable<readonly [string, Uint8Array]> = []): MemoryFiles {
  const files = new Map(initial);
  return {
    files,
    async *list(prefix, after) {
      for (const path of [...files.keys()].toSorted()) if (path.startsWith(prefix) && (after === undefined || path > after)) yield { key: path, cursor: path };
    },
    get: (path) => Promise.resolve(files.get(path) ?? null),
    createIfAbsent(path, bytes) {
      if (files.has(path)) return Promise.resolve('exists');
      files.set(path, bytes.slice());
      return Promise.resolve('created');
    },
  };
}

// The export file: a one-line header, then for each file the length of its path (4 bytes), the
// path, the length of its content (8 bytes) and the content. Lengths are little-endian.
const HEADER = new TextEncoder().encode('local-first-export 1\n');

export function pack(files: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const entries = [...files].toSorted(([left], [right]) => (left < right ? -1 : 1)).map(([path, content]) => ({ path: new TextEncoder().encode(path), content }));
  const out = new Uint8Array(entries.reduce((size, { path, content }) => size + 12 + path.byteLength + content.byteLength, HEADER.byteLength));
  const view = new DataView(out.buffer);
  out.set(HEADER, 0);
  let at = HEADER.byteLength;
  for (const { path, content } of entries) {
    view.setUint32(at, path.byteLength, true);
    out.set(path, at + 4);
    view.setBigUint64(at + 4 + path.byteLength, BigInt(content.byteLength), true);
    out.set(content, at + 12 + path.byteLength);
    at += 12 + path.byteLength + content.byteLength;
  }
  return out;
}

const broken = (): SyncError => new SyncError('unsupported-format', 'This is not an export file, or it is damaged.');

export function unpack(bytes: Uint8Array): MemoryFiles {
  if (bytes.byteLength < HEADER.byteLength || HEADER.some((byte, index) => bytes[index] !== byte)) throw broken();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files: [string, Uint8Array][] = [];
  let at = HEADER.byteLength;
  while (at < bytes.byteLength) {
    if (at + 4 > bytes.byteLength) throw broken();
    const pathLength = view.getUint32(at, true);
    const contentAt = at + 12 + pathLength;
    if (contentAt > bytes.byteLength) throw broken();
    const contentLength = Number(view.getBigUint64(at + 4 + pathLength, true));
    if (contentAt + contentLength > bytes.byteLength) throw broken();
    files.push([new TextDecoder().decode(bytes.subarray(at + 4, at + 4 + pathLength)), bytes.slice(contentAt, contentAt + contentLength)]);
    at = contentAt + contentLength;
  }
  return memoryFiles(files);
}
