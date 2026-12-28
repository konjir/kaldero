// The real Clock, IdGenerator and Hasher, and the device every shell starts on them. They need
// only web-standard APIs (Date, Web Crypto), so the same code serves the browser, Node, Bun
// and Electron.
import type { Clock, Device, Hasher, IdGenerator } from '@starter/core';
import { openDevice, type DeviceStorage, type Schema } from '@starter/storage-sqlite';

export const systemClock: Clock = { now: () => Date.now() };

const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * UUID version 7: 48 bits of time, then 74 random bits. IDs made later sort later, which keeps
 * SQLite's primary-key index compact, and two devices never need to coordinate.
 */
export function randomIdGenerator(clock: Clock = systemClock): IdGenerator {
  return {
    next() {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const now = clock.now();
      for (let index = 0; index < 6; index += 1) bytes[index] = Math.floor(now / 2 ** (8 * (5 - index))) % 256;
      bytes[6] = (bytes[6]! & 0x0f) | 0x70;
      bytes[8] = (bytes[8]! & 0x3f) | 0x80;
      const id = hex(bytes);
      return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
    },
  };
}

export const webCryptoHasher: Hasher = {
  // The cast only narrows the buffer type: Web Crypto's typings exclude shared memory, which blobs never use.
  sha256: async (bytes) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))),
};

/**
 * Starts a device on a platform's storage: `nodeStorage(folder)`, `webStorage()`, or any other
 * that passes `sqliteDeviceContract`. This one call is what a shell's composition root chooses
 * its data with, so swapping the platform is swapping its second argument.
 */
export const startDevice = (schema: Schema, storage: DeviceStorage): Promise<Device> => openDevice({ schema, storage, hasher: webCryptoHasher, clock: systemClock, ids: randomIdGenerator() });
