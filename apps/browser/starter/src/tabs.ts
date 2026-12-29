import { answer, connect, failed, type Handle, type Peer, type Send, type Started } from '@konjir/client-api';
import { deviceOwner, PortError } from '@konjir/core';

// Only one tab can hold the storage. That tab leads: it opens the storage and answers every
// tab's calls. The others follow: they send their calls to the leader and wait for the reply.
// When the leader closes, one of the followers takes its place. So every tab works, and there
// is still only ever one writer.

/**
 * What the tabs say to each other. Every tab hears everything, so a JSON-RPC message goes with
 * who it is for: the leader, or the tab that asked. A new leader says so.
 */
type Frame = { readonly to: 'leader'; readonly from: string; readonly message: unknown } | { readonly to: string; readonly message: unknown } | { readonly leader: true };

const LOCK = 'leader';
/** A leader that died before answering can't be asked what it did, so its callers are told to try again. */
const lost = (): PortError => new PortError('unavailable', 'The tab that was holding the data was closed. Try again.');

/**
 * Carries this tab's calls to the app: started here if this tab leads, and in the leading tab
 * if it doesn't. Every tab is the person's own, so the leader answers them all as `deviceOwner`.
 */
export function shareAcrossTabs(start: () => Promise<Started>): Send {
  const me = crypto.randomUUID();
  const channel = new BroadcastChannel('client-api');
  const post = (frame: Frame): void => {
    channel.postMessage(frame);
  };
  const listeners = new Set<(message: unknown) => void>();
  /** This tab's end of the way to the leader. A new leader gets a new one. */
  const toLeader = (): Peer =>
    connect({
      post: (message) => post({ to: 'leader', from: me, message }),
      receive(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });
  let leader = toLeader();
  /** Set once this tab leads. */
  let handle: Handle | undefined;

  const giveUpOnWaiting = (): void => {
    leader.close(lost());
    leader = toLeader();
  };

  /** Runs for as long as this tab is open, holding the lock. */
  const lead = (): Promise<never> => {
    const started = start();
    handle = (method, input, caller) => started.then((app) => app.handle(method, input, caller), failed);
    giveUpOnWaiting();
    post({ leader: true });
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

  channel.addEventListener('message', (event: MessageEvent<Frame>) => {
    const frame = event.data;
    if ('leader' in frame) giveUpOnWaiting();
    else if (frame.to === me) for (const listener of listeners) listener(frame.message);
    else if (frame.to === 'leader' && 'from' in frame && handle !== undefined) {
      // Another tab's call is checked like any call from outside: by the handler, against the method's schema.
      const serve = handle;
      void answer(frame.message, (method, input) => serve(method, input, deviceOwner)).then((response) => {
        if (response !== undefined) post({ to: frame.from, message: response });
      });
    }
  });

  return async (method, input) => {
    await roleKnown;
    return handle === undefined ? leader.send(method, input) : handle(method, input, deviceOwner);
  };
}
