import { createClient, createHandler, failed, type ClientApi, type Reply, type Started } from '@starter/starter-client-api';

// Only one tab can hold the storage. That tab leads: it opens the storage and answers every
// tab's calls. The others follow: they send their calls to the leader and wait for the reply.
// When the leader closes, one of the followers takes its place. So every tab works, and there
// is still only ever one writer.

type Message =
  | { readonly type: 'call'; readonly id: number; readonly from: string; readonly method: unknown; readonly args: unknown }
  | { readonly type: 'reply'; readonly id: number; readonly to: string; readonly reply: Reply }
  | { readonly type: 'leader' };

const LOCK = 'leader';
const lost: Reply = { ok: false, error: { name: 'ApiError', code: 'unavailable', message: 'The tab that was holding the data was closed. Try again.' } };

/** The API for this tab: served here if this tab leads, and by the leading tab if it doesn't. */
export function shareAcrossTabs(start: () => Promise<Started<ClientApi>>): ClientApi {
  const me = crypto.randomUUID();
  const channel = new BroadcastChannel('client-api');
  const post = (message: Message): void => {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel takes no origin
    channel.postMessage(message);
  };
  const waiting = new Map<number, (reply: Reply) => void>();
  let lastCall = 0;
  /** Set once this tab leads. */
  let handle: ((method: unknown, args: unknown) => Promise<Reply>) | undefined;

  /** A leader that died before answering can't be asked what it did, so its callers are told to try again. */
  const giveUpOnWaiting = (): void => {
    for (const answer of waiting.values()) answer(lost);
    waiting.clear();
  };

  /** Runs for as long as this tab is open, holding the lock. */
  const lead = (): Promise<never> => {
    const started = start().then(({ api }) => createHandler(api));
    handle = (method, args) => started.then((run) => run(method, args), failed);
    giveUpOnWaiting();
    post({ type: 'leader' });
    return new Promise<never>(() => undefined);
  };

  const roleKnown = new Promise<void>((known) => {
    void navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
      if (lock === null) {
        known();
        // Wait in line. The browser gives the lock to the next tab when the leader closes.
        void navigator.locks.request(LOCK, lead);
        return;
      }
      const leading = lead();
      known();
      await leading;
    });
  });

  channel.addEventListener('message', (event: MessageEvent<Message>) => {
    const message = event.data;
    if (message.type === 'call') {
      // Another tab's call is checked like any call from outside: by the handler, against the method schemas.
      if (handle !== undefined) void handle(message.method, message.args).then((reply) => post({ type: 'reply', id: message.id, to: message.from, reply }));
    } else if (message.type === 'reply') {
      if (message.to !== me) return;
      waiting.get(message.id)?.(message.reply);
      waiting.delete(message.id);
    } else giveUpOnWaiting();
  });

  return createClient(async (method, args) => {
    await roleKnown;
    if (handle !== undefined) return handle(method, args);
    return new Promise<Reply>((answer) => {
      lastCall += 1;
      waiting.set(lastCall, answer);
      post({ type: 'call', id: lastCall, from: me, method, args });
    });
  });
}
