// The composition root: the one place in this shell that chooses adapters and wires them to
// ports. To swap one, change it here and nowhere else.
import { jwtSignIn } from '@konjir/adapters-jwt';
import { folderRemoteStore } from '@konjir/adapters-node';
import { webCryptoHasher } from '@konjir/adapters-standard';
import { compose, logged, methodsOf } from '@konjir/client-api';
import { httpHost } from '@konjir/http';
import { mcpOverHttp } from '@konjir/mcp';
import { serverModules } from '@konjir/starter-core';
import { appInfo } from '@konjir/starter-core/app-info';
import { join } from 'node:path';
import manifest from '../package.json' with { type: 'json' };
import type { Config } from './config.ts';

/** A web-standard server: a request in, its response out. */
export type Serve = (request: Request) => Response | Promise<Response>;

/** Where an agent's host finds the server's methods as MCP tools. */
export const MCP_PATH = '/mcp';

/**
 * Hosts the app's server modules over HTTP: for the app's own front ends at `/rpc`, and for
 * agents at `/mcp`. A port they need and don't get here is a type error.
 */
export function startApp(config: Config): Serve {
  const signIn = jwtSignIn({ issuer: config.AUTH_ISSUER, audience: config.AUTH_AUDIENCE, keys: config.AUTH_KEYS });
  const handle = logged(compose(serverModules, { remoteStore: folderRemoteStore(join(config.DATA_FOLDER, 'remote')), hasher: webCryptoHasher }));
  const app = httpHost({ handle, signIn, origins: config.ALLOWED_ORIGINS, maxBytes: config.MAX_REQUEST_BYTES });
  // Agents get what the app does, and not the files devices sync through.
  const forAgents = methodsOf(serverModules).filter((method) => !method.name.startsWith('remote.'));
  const agents = mcpOverHttp({ name: appInfo.id, version: manifest.version, instructions: `${appInfo.name}: ${appInfo.description}`, methods: forAgents, handle, signIn });
  app.all(MCP_PATH, (c) => agents.fetch(c.req.raw));
  return app.fetch;
}
