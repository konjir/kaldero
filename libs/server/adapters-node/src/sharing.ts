import { createPending, fromWire, PortError, toWire, type Answer, type Sharing } from '@starter/core';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';

const SQLITE_BUSY = 5;
const LENGTH = 4;

const length = (value: number): Buffer => {
  const bytes = Buffer.alloc(LENGTH);
  bytes.writeUInt32BE(value);
  return bytes;
};

/**
 * Sends one message: its size, then its JSON, then each byte array that was in it, every part
 * with its length before it. The processes at the two ends may be different runtimes (Node,
 * Electron, an editor's extension host), so nothing here depends on the runtime's own format.
 */
function send(socket: Socket, message: unknown): void {
  const { json, bytes } = toWire(message);
  const parts = [Buffer.from(json), ...bytes].flatMap((part) => [length(part.byteLength), part]);
  socket.write(length(parts.reduce((size, part) => size + part.byteLength, 0)));
  for (const part of parts) socket.write(part);
}

function read(message: Buffer): unknown {
  const parts: Buffer[] = [];
  for (let at = 0; at < message.length; ) {
    const end = at + LENGTH + message.readUInt32BE(at);
    parts.push(message.subarray(at + LENGTH, end));
    at = end;
  }
  const [json, ...bytes] = parts;
  return fromWire(json?.toString() ?? 'null', bytes);
}

/** Calls `receive` with each whole message that arrives. */
function receiveFrom(socket: Socket, receive: (message: unknown) => void): void {
  let chunks: Buffer[] = [];
  let size = 0;
  socket.on('data', (chunk: Buffer) => {
    chunks.push(chunk);
    size += chunk.length;
    while (size >= LENGTH) {
      if (chunks[0]!.length < LENGTH) chunks = [Buffer.concat(chunks)];
      const end = LENGTH + chunks[0]!.readUInt32BE(0);
      // A large message arrives in many pieces. They are joined once, when the last is here.
      if (size < end) return;
      const all = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks);
      const rest = all.subarray(end);
      chunks = rest.length === 0 ? [] : [rest];
      size = rest.length;
      receive(read(all.subarray(LENGTH, end)));
    }
  });
}

/**
 * Processes on one machine that share the data in `folder`. The one that holds it listens on a
 * local socket, and the others send it what they ask.
 *
 * Which process holds is decided by SQLite's own lock on a file kept for nothing else. The
 * operating system drops that lock when the process ends, however it ends, so a crash never
 * leaves the folder held. The socket is made in a private temporary folder, because a socket's
 * path must be short, and the holder writes where it is to `holder.address`.
 */
export function socketSharing(folder: string): Sharing {
  const addressFile = join(folder, 'holder.address');
  const pending = createPending();
  const followers = new Set<Socket>();
  let left = false;
  let lock: DatabaseSync | undefined;
  let server: Server | undefined;
  let socketFolder: string | undefined;
  /** The connection to the holder, while this process follows. */
  let holder: Socket | undefined;

  function tryToHold(): boolean {
    const candidate = new DatabaseSync(join(folder, 'holder.lock'));
    try {
      candidate.exec('begin exclusive');
    } catch (error) {
      candidate.close();
      if ((error as { errcode?: unknown } | null)?.errcode === SQLITE_BUSY) return false;
      throw new PortError('unavailable', 'The data folder can’t be held.', { cause: error });
    }
    lock = candidate;
    return true;
  }

  async function serve(answer: Answer): Promise<void> {
    // Windows has no socket files: a pipe's name is its address.
    if (process.platform !== 'win32') socketFolder = await mkdtemp(join(tmpdir(), 'holder-'));
    const address = socketFolder === undefined ? `\\\\.\\pipe\\holder-${randomUUID()}` : join(socketFolder, 'socket');
    const listening = createServer((socket) => {
      followers.add(socket);
      socket.on('close', () => followers.delete(socket));
      socket.on('error', () => socket.destroy());
      receiveFrom(socket, (message) => {
        const { id, request } = message as { id: number; request: unknown };
        answer(request).then(
          (value) => send(socket, { id, ok: true, value }),
          () => send(socket, { id, ok: false }),
        );
      });
    });
    server = listening;
    await new Promise<void>((resolve, reject) => {
      listening.once('error', reject);
      listening.listen(address, resolve);
    });
    // Written whole or not at all, so that no process reads half an address.
    await writeFile(`${addressFile}.new`, address);
    await rename(`${addressFile}.new`, addressFile);
  }

  /** Connects to the holder. False when it isn't there: it has gone, or has not said where it is yet. */
  async function follow(whenLost: () => void): Promise<boolean> {
    const address = await readFile(addressFile, 'utf8').catch(() => undefined);
    if (address === undefined) return false;
    return new Promise((resolve) => {
      const socket = connect(address);
      socket.on('error', () => socket.destroy());
      socket.once('connect', () => {
        holder = socket;
        resolve(true);
      });
      socket.on('close', () => {
        resolve(false);
        if (holder !== socket) return;
        holder = undefined;
        // The holder can't be asked what it did with these.
        pending.failAll(new PortError('unavailable', 'The copy of the app that held the data was closed. Try again.'));
        whenLost();
      });
      receiveFrom(socket, (message) => {
        const { id, ok, value } = message as { id: number; ok: boolean; value?: unknown };
        if (ok) pending.answer(id, value);
        else pending.fail(id, new PortError('unknown', 'The copy of the app that holds the data could not answer.'));
      });
    });
  }

  /** Holds if nobody does, and follows the holder otherwise. Tries again while the holder is changing. */
  async function elect(hold: () => Answer): Promise<void> {
    if (left) return;
    if (tryToHold()) return serve(hold());
    if (await follow(() => void elect(hold).catch(() => undefined))) return;
    await wait(25);
    return elect(hold);
  }

  return {
    async join(hold) {
      await mkdir(folder, { recursive: true });
      await elect(hold);
    },
    ask(request) {
      const to = holder;
      if (to === undefined) return Promise.reject(new PortError('unavailable', 'No copy of the app holds the data right now. Try again.'));
      return pending.ask((id) => send(to, { id, request }));
    },
    async leave() {
      left = true;
      holder?.destroy();
      if (lock === undefined) return;
      // Whoever holds next must find nothing of this holder's. So the lock goes last.
      for (const socket of followers) socket.destroy();
      await new Promise((closed) => server?.close(closed) ?? closed(undefined));
      await rm(addressFile, { force: true });
      if (socketFolder !== undefined) await rm(socketFolder, { recursive: true, force: true });
      lock.close();
      lock = undefined;
    },
  };
}
