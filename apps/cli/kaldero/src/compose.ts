// The composition root: the one place in this shell that chooses adapters and wires them to
// ports. To swap one, change it here and nowhere else.
import { nodeStorage } from '@konjir/adapters-node';
import { randomIdGenerator, startDevice, systemClock } from '@konjir/adapters-standard';
import { compose, type Started } from '@konjir/client-api';
import { thisMachine } from '@konjir/kaldero-adapters-machine';
import { deviceModules } from '@konjir/kaldero-core';
import { schema } from '@konjir/kaldero-storage';

/** Starts this device on the data in `folder`, and hosts the app's modules on it. A port they need and don't get here is a type error. */
export async function startApp(folder: string): Promise<Started> {
  const machine = await thisMachine(folder, { clock: systemClock, ids: randomIdGenerator() });
  const device = await startDevice(schema, nodeStorage(folder));
  return { handle: compose(deviceModules, { ...device, ...machine }), close: () => device.close() };
}
