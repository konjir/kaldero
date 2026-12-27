import { SyncError } from './errors.ts';

/**
 * How files are changed on their way to and from a remote: encryption, compression, or nothing.
 * Encoding happens just before upload and decoding just after download, so hashes are always
 * of the decoded content.
 */
export interface Codec {
  /** Stored with the space on the remote. Devices that name different codecs refuse to sync. */
  readonly name: string;
  encode(bytes: Uint8Array): Promise<Uint8Array>;
  /** Throws a `SyncError` with code `undecodable` when the bytes can't be decoded. */
  decode(bytes: Uint8Array): Promise<Uint8Array>;
}

export const noEncoding: Codec = {
  name: 'none',
  encode: (bytes) => Promise.resolve(bytes),
  decode: (bytes) => Promise.resolve(bytes),
};

/** A Web Crypto key. Named this way because the type has no one global name across browsers, Node and Bun. */
export type EncryptionKey = Parameters<typeof crypto.subtle.encrypt>[1];

const VERSION = 1;
const IV_LENGTH = 12;
const usable = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => bytes as Uint8Array<ArrayBuffer>;

/**
 * Encrypts with AES-256-GCM through Web Crypto. Each file gets a fresh random IV, kept in front
 * of the ciphertext. A file that was altered, or encrypted with another key, fails to decode.
 *
 * The app creates, stores and shares the key. A remote still sees file names, sizes and times:
 * a blob's name is the hash of its unencrypted content.
 */
export function encryptionCodec(key: EncryptionKey): Codec {
  return {
    name: 'aes-256-gcm',
    async encode(bytes) {
      const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
      const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, usable(bytes)));
      const out = new Uint8Array(1 + IV_LENGTH + sealed.byteLength);
      out[0] = VERSION;
      out.set(iv, 1);
      out.set(sealed, 1 + IV_LENGTH);
      return out;
    },
    async decode(bytes) {
      if (bytes[0] !== VERSION || bytes.byteLength < 1 + IV_LENGTH) throw new SyncError('undecodable', 'This file is not in the encrypted format.');
      try {
        const iv = usable(bytes.subarray(1, 1 + IV_LENGTH));
        return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, usable(bytes.subarray(1 + IV_LENGTH))));
      } catch (error) {
        throw new SyncError('undecodable', 'This file could not be decrypted. The key is wrong, or the file was altered.', { cause: error });
      }
    },
  };
}

/** A new key for `encryptionCodec`. Exportable, so that the app can store it and pass it to another device. */
export function generateEncryptionKey(): Promise<EncryptionKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}
