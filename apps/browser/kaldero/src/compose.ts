// The composition root: the one place in this shell that chooses adapters and wires them to
// ports. To swap one, change it here and nowhere else.
import { startDevice } from '@konjir/adapters-standard';
import { webStorage } from '@konjir/adapters-web';
import { compose, type Started } from '@konjir/client-api';
import { logEvent } from '@konjir/core';
import { deviceModules } from '@konjir/kaldero-core';
import { schema } from '@konjir/kaldero-storage';

/** Starts this device on the browser's storage, and hosts the app's modules on it. Only one tab at a time can do this. */
export async function startApp(): Promise<Started> {
  const device = await startDevice(schema, webStorage());
  // Until the browser agrees, it may clear the data when the device runs short of space. The app
  // doesn't wait for the answer: Firefox asks the person, and they may take their time.
  void device.storageInfo
    .persist()
    .catch(() => false)
    .then((granted) => logEvent('storage.persist', { granted }));
  return { handle: compose(deviceModules, device), close: () => device.close() };
}
