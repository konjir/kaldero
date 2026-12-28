/** Requests sent somewhere that answers out of order, each waiting for the answer with its number. */
export interface Pending {
  /** Gives the request a number, hands it to `send`, and resolves with its answer. */
  ask(send: (id: number) => void): Promise<unknown>;
  answer(id: number, value: unknown): void;
  fail(id: number, error: Error): void;
  /** Fails every request still waiting: the other side is gone. */
  failAll(error: Error): void;
}

export function createPending(): Pending {
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let last = 0;
  const take = (id: number) => {
    const request = waiting.get(id);
    waiting.delete(id);
    return request;
  };
  return {
    ask: (send) =>
      new Promise((resolve, reject) => {
        last += 1;
        waiting.set(last, { resolve, reject });
        send(last);
      }),
    answer: (id, value) => take(id)?.resolve(value),
    fail: (id, error) => take(id)?.reject(error),
    failAll(error) {
      for (const request of waiting.values()) request.reject(error);
      waiting.clear();
    },
  };
}
