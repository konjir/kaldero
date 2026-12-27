import { describe, expect, it } from 'bun:test';
import * as fc from 'fast-check';
import { encryptionCodec, formatHlc, generateEncryptionKey, isChange, memoryFiles, noEncoding, only, pack, remoteBatches, remoteBlobs, remoteDevices, remoteSpaces, SyncError, unpack, type Change } from '../src/index.ts';

const code = async (action: () => unknown): Promise<string | undefined> => {
  try {
    await action();
  } catch (error) {
    return error instanceof SyncError ? error.code : `not a SyncError: ${String(error)}`;
  }
  return undefined;
};

describe('encryption codec', () => {
  it('returns what was put in, and never the same ciphertext twice', async () => {
    const codec = encryptionCodec(await generateEncryptionKey());
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 300 }), async (bytes) => {
        const sealed = await codec.encode(bytes);
        expect(Array.from(await codec.decode(sealed))).toEqual(Array.from(bytes));
        expect(Array.from(await codec.encode(bytes))).not.toEqual(Array.from(sealed));
        expect(sealed.byteLength).toBe(bytes.byteLength + 29);
      }),
      { numRuns: 50 },
    );
  });

  it('refuses a file that was altered anywhere, cut short, or sealed with another key', async () => {
    const codec = encryptionCodec(await generateEncryptionKey());
    const other = encryptionCodec(await generateEncryptionKey());
    const sealed = await codec.encode(new TextEncoder().encode('the content of a file'));
    await fc.assert(
      fc.asyncProperty(fc.nat(sealed.byteLength - 1), fc.integer({ min: 1, max: 255 }), async (at, flip) => {
        const altered = sealed.slice();
        altered[at] = (altered[at] ?? 0) ^ flip;
        expect(await code(() => codec.decode(altered))).toBe('undecodable');
      }),
      { numRuns: 60 },
    );
    expect(await code(() => codec.decode(sealed.subarray(0, 20)))).toBe('undecodable');
    expect(await code(() => codec.decode(new Uint8Array()))).toBe('undecodable');
    expect(await code(() => other.decode(sealed))).toBe('undecodable');
    expect(new TextDecoder().decode(sealed).includes('content')).toBe(false);
  });

  it('does nothing when there is no encoding', async () => {
    const bytes = Uint8Array.of(1, 2, 3);
    expect(await noEncoding.decode(await noEncoding.encode(bytes))).toBe(bytes);
  });
});

describe('export file', () => {
  const path = fc.array(fc.string({ minLength: 1, maxLength: 6 }), { minLength: 1, maxLength: 3 }).map((parts) => parts.join('/'));
  const files = fc.uniqueArray(fc.tuple(path, fc.uint8Array({ maxLength: 40 })), { maxLength: 12, selector: ([name]) => name });

  it('unpacks to exactly the files that were packed', () => {
    fc.assert(
      fc.property(files, (entries) => {
        const unpacked = unpack(pack(new Map(entries)));
        expect([...unpacked.files].map(([name, bytes]) => [name, Array.from(bytes)]).toSorted()).toEqual(entries.map(([name, bytes]) => [name, Array.from(bytes)]).toSorted());
      }),
    );
  });

  it('refuses a file that is cut short or is not an export', async () => {
    const packed = pack(new Map([['home/space.json', Uint8Array.of(1, 2, 3, 4, 5)]]));
    for (let length = 0; length < packed.byteLength; length += 1) {
      const cut = packed.subarray(0, length);
      // Cut exactly after the header, it is a valid export of nothing.
      if (length !== 21) expect(await code(() => unpack(cut))).toBe('unsupported-format');
    }
    expect(await code(() => unpack(new TextEncoder().encode('PK\u0003\u0004 some other kind of file')))).toBe('unsupported-format');
  });

  it('lists files in path order, by prefix and after a cursor, and never overwrites', async () => {
    const held = memoryFiles([['b/2', Uint8Array.of(2)]]);
    expect(await held.createIfAbsent('b/1', Uint8Array.of(1))).toBe('created');
    expect(await held.createIfAbsent('b/1', Uint8Array.of(9))).toBe('exists');
    await held.createIfAbsent('a/1', Uint8Array.of(0));
    const list = async (prefix: string, after?: string): Promise<string[]> => {
      const names: string[] = [];
      for await (const { key } of held.list(prefix, after)) names.push(key);
      return names;
    };
    expect(await list('')).toEqual(['a/1', 'b/1', 'b/2']);
    expect(await list('b/')).toEqual(['b/1', 'b/2']);
    expect(await list('b/', 'b/1')).toEqual(['b/2']);
    expect(Array.from((await held.get('b/1')) ?? [])).toEqual([1]);
    expect(await held.get('c')).toBe(null);
  });
});

describe('remote layout', () => {
  const change: Change = { id: 'c1', deviceId: 'phone', timestamp: formatHlc(1, 0), schemaVersion: 1, entity: 'card', entityId: 'a', operation: 'put', fields: { text: 'x' } };

  it('accepts a well-formed change and nothing else', () => {
    expect(isChange(change)).toBe(true);
    expect(isChange({ ...change, operation: 'delete', fields: {} })).toBe(true);
    for (const broken of [null, 'c1', [], { ...change, id: '' }, { ...change, id: 7 }, { ...change, timestamp: 'yesterday' }, { ...change, schemaVersion: 0 }, { ...change, schemaVersion: 1.5 }, { ...change, operation: 'drop' }, { ...change, fields: null }, { ...change, fields: [] }, { ...change, entity: undefined }]) {
      expect(isChange(broken)).toBe(false);
    }
  });

  it('keeps each space, device and blob in its own place, encoded on the way in and decoded on the way out', async () => {
    const remote = memoryFiles();
    const codec = encryptionCodec(await generateEncryptionKey());
    const hash = 'ab'.repeat(32);
    const blobs = remoteBlobs(remote, codec, 'home');
    expect(await blobs.has(hash)).toBe(false);
    expect(await blobs.putIfAbsent(hash, Uint8Array.of(1, 2, 3))).toBe('created');
    expect(await blobs.putIfAbsent(hash, Uint8Array.of(1, 2, 3))).toBe('exists');
    expect(await blobs.has(hash)).toBe(true);
    expect(Array.from((await blobs.get(hash)) ?? [])).toEqual([1, 2, 3]);
    expect(await remoteBlobs(remote, codec, 'elsewhere').has(hash)).toBe(false);
    expect([...remote.files.keys()]).toEqual([`home/blobs/ab/${hash}`]);
    expect(remote.files.get(`home/blobs/ab/${hash}`)?.byteLength).toBe(3 + 29);

    const batches = remoteBatches(remote, noEncoding, 'home', 'phone');
    await batches.putIfAbsent('000000000001-000000000002.json', Uint8Array.of(7));
    await remoteBatches(remote, noEncoding, 'home', 'phone-2').putIfAbsent('000000000001-000000000001.json', Uint8Array.of(8));
    const names: string[] = [];
    for await (const { key } of batches.list()) names.push(key);
    expect(names).toEqual(['000000000001-000000000002.json']);

    const listed: string[] = [];
    for await (const { key } of blobs.list()) listed.push(key);
    expect(listed).toEqual([hash]);

    await remote.createIfAbsent('home/space.json', Uint8Array.of(1));
    await remote.createIfAbsent('home/devices/phone.json', Uint8Array.of(1));
    await remote.createIfAbsent('elsewhere/space.json', Uint8Array.of(1));
    expect(await remoteSpaces(remote)).toEqual(['elsewhere', 'home']);
    expect(await remoteDevices(remote, 'home')).toEqual(['phone']);
    expect(await remoteDevices(remote, 'elsewhere')).toEqual([]);
  });

  it('narrows a store to a few items without listing the rest', async () => {
    const remote = memoryFiles();
    const blobs = remoteBlobs(remote, noEncoding, 'home');
    const narrowed = only(blobs, ['b', 'a', 'b']);
    const keys: string[] = [];
    for await (const { key } of narrowed.list('a')) keys.push(key);
    expect(keys).toEqual(['b']);
    expect(typeof narrowed.has).toBe('function');
  });
});
