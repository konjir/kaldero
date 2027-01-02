// The whole app on in-memory adapters. The tests of every feature start from this.
import { fakeClock, fakeIdGenerator, startMemoryDevice, type MemoryDevice } from '@konjir/adapters-memory';
import { compose, createClient, type Handle } from '@konjir/client-api';
import { deviceOwner } from '@konjir/core';
import { memoryMachine } from '@konjir/kaldero-adapters-memory';
import { deviceModules, type Api, type Machine } from '@konjir/kaldero-core';
import { schema } from '@konjir/kaldero-storage';
import type { DeviceStorage } from '@konjir/storage-sqlite';

export interface MemoryApp extends MemoryDevice {
  /** Pass this to `startMemoryApp` to start again on the same machine. */
  readonly machine: Machine;
  /** What every shell gives its transport: takes a call from anyone, and checks it. */
  readonly handle: Handle;
  /** The API as the UI has it, called as the person whose device it is. */
  readonly api: Api;
}

/**
 * Starts the app as a composition root does, on a device in memory. To see what survives a
 * restart, close it and start again with the same `storage`. A `machine` with harnesses on it is
 * `memoryMachine` with `memoryHarness`es.
 */
export async function startMemoryApp(storage?: DeviceStorage, machine: Machine = memoryMachine({ clock: fakeClock(1_800_000_000_000), ids: fakeIdGenerator('machine') })): Promise<MemoryApp> {
  const device = await startMemoryDevice(schema, storage);
  const handle = compose(deviceModules, { ...device, ...machine });
  return { ...device, machine, handle, api: createClient<Api>((method, input) => handle(method, input, deviceOwner)) };
}
