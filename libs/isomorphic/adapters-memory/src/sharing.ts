import { PortError, type Answer, type Sharing } from '@starter/core';

interface Copy {
  hold(): Answer;
  /** Set once this copy holds. */
  answer?: Answer;
  /** Ends each request this copy, as holder, has not answered yet. */
  readonly unanswered: Set<() => void>;
}

/**
 * Copies that meet in memory. Each call of the function it returns is another copy, as another
 * tab or process would be. What they say to each other is copied on the way, as a real
 * boundary does.
 */
export function memorySharing(): () => Sharing {
  const waiting: Copy[] = [];
  let holder: Copy | undefined;

  const handOver = (): void => {
    holder = waiting.shift();
    if (holder !== undefined) holder.answer = holder.hold();
  };

  return () => {
    let me: Copy | undefined;
    return {
      join(hold) {
        me = { hold, unanswered: new Set() };
        waiting.push(me);
        if (holder === undefined) handOver();
        return Promise.resolve();
      },
      ask(request) {
        const asked = holder;
        const answer = asked?.answer;
        if (asked === undefined || answer === undefined) return Promise.reject(new PortError('unavailable', 'No copy of the app holds the data right now. Try again.'));
        return new Promise((resolve, reject) => {
          const gone = (): void => reject(new PortError('unavailable', 'The copy of the app that held the data was closed. Try again.'));
          asked.unanswered.add(gone);
          answer(structuredClone(request))
            .then(
              (value) => resolve(structuredClone(value)),
              () => reject(new PortError('unknown', 'The copy of the app that holds the data could not answer.')),
            )
            .finally(() => asked.unanswered.delete(gone));
        });
      },
      leave() {
        if (me === undefined) return Promise.resolve();
        if (holder === me) {
          for (const gone of me.unanswered) gone();
          handOver();
        } else waiting.splice(waiting.indexOf(me), 1);
        me = undefined;
        return Promise.resolve();
      },
    };
  };
}
