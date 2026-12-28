// The composition root: the one place in this shell that chooses adapters and wires them to
// ports. To swap one, change it here and nowhere else.
import { nodeStorage } from '@starter/adapters-node';
import { startDevice } from '@starter/adapters-standard';
import type { ClientApi, Started } from '@starter/starter-client-api';
import { createApi } from '@starter/starter-core';
import { schema } from '@starter/starter-storage';

/** Starts this device on the data in `folder`, and builds the API on it. */
export async function startApi(folder: string): Promise<Started<ClientApi>> {
  const device = await startDevice(schema, nodeStorage(folder));
  return { api: createApi(device), close: () => device.close() };
}
