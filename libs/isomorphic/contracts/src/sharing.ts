import type { Answer, Sharing } from '@starter/core';
import { expectPortError, plain, type Factory, type TestApi } from './test-api.ts';

const nothing = (): void => undefined;

/** A copy that says who it is in every answer, and tells when it came to hold. */
function copy(sharing: Sharing, name: string, answer: Answer = async (request) => ({ by: name, request })) {
  let nowHolds = nothing;
  const holds = new Promise<void>((resolve) => {
    nowHolds = resolve;
  });
  let holding = false;
  const joined = sharing.join(() => {
    holding = true;
    nowHolds();
    return answer;
  });
  return { sharing, joined, holds, holding: () => holding };
}

/**
 * `make` gives one place where copies meet, as the function that makes a copy there: each call
 * of that function is another tab or process.
 */
export function sharingContract(make: Factory<() => Sharing>, { describe, it, expect }: TestApi): void {
  describe('Sharing contract', () => {
    it('lets the first copy hold, and has it answer the others', async () => {
      const another = await make();
      const first = copy(another(), 'first');
      await first.joined;
      const second = copy(another(), 'second');
      const third = copy(another(), 'third');
      await Promise.all([second.joined, third.joined]);
      expect([first.holding(), second.holding(), third.holding()]).toEqual([true, false, false]);
      expect(await second.sharing.ask({ n: 1 })).toEqual({ by: 'first', request: { n: 1 } });
      // Answers come back to the one that asked, in whatever order they are ready.
      expect(await Promise.all([third.sharing.ask('a'), second.sharing.ask('b'), third.sharing.ask('c')])).toEqual([
        { by: 'first', request: 'a' },
        { by: 'first', request: 'b' },
        { by: 'first', request: 'c' },
      ]);
      // A list keeps its length where an item is undefined, as the arguments of a call may be.
      const { request } = (await second.sharing.ask([undefined, 'second'])) as { request: unknown[] };
      expect([request.length, request[0], request[1]]).toEqual([2, undefined, 'second']);
      await Promise.all([third.sharing.leave(), second.sharing.leave()]);
      await first.sharing.leave();
    });

    it('carries bytes both ways, with the data around them', async () => {
      const another = await make();
      const holder = copy(another(), 'holder', async (request) => {
        const { bytes } = request as { bytes: Uint8Array };
        return { doubled: Uint8Array.from(bytes, (byte) => byte * 2), was: bytes instanceof Uint8Array, nothing: null, list: [1, 'two', true] };
      });
      await holder.joined;
      const asker = copy(another(), 'asker');
      await asker.joined;
      const answer = (await asker.sharing.ask({ bytes: Uint8Array.of(1, 2, 3) })) as { doubled: Uint8Array; was: boolean; nothing: null; list: unknown[] };
      expect(answer.doubled instanceof Uint8Array).toBe(true);
      expect(plain(answer.doubled)).toEqual([2, 4, 6]);
      expect([answer.was, answer.nothing, answer.list]).toEqual([true, null, [1, 'two', true]]);
      await asker.sharing.leave();
      await holder.sharing.leave();
    });

    it('hands over to another copy when the holder leaves', async () => {
      const another = await make();
      const first = copy(another(), 'first');
      await first.joined;
      const second = copy(another(), 'second');
      await second.joined;
      await first.sharing.leave();
      await second.holds;

      const third = copy(another(), 'third');
      await third.joined;
      expect(third.holding()).toBe(false);
      expect(await third.sharing.ask('who')).toEqual({ by: 'second', request: 'who' });
      // The one that left can come back, as one of the others.
      const back = copy(another(), 'first again');
      await back.joined;
      expect(await back.sharing.ask('who')).toEqual({ by: 'second', request: 'who' });
      await Promise.all([third.sharing.leave(), back.sharing.leave()]);
      await second.sharing.leave();
    });

    it('fails a request as unavailable when the holder goes before answering it', async () => {
      const another = await make();
      const holder = copy(another(), 'holder', () => new Promise(() => undefined));
      await holder.joined;
      const asker = copy(another(), 'asker');
      await asker.joined;
      const asked = asker.sharing.ask('never answered');
      // The request is on its way before the holder goes.
      const failed = expectPortError(expect, () => asked, 'unavailable');
      await holder.sharing.leave();
      await failed;
      // The one that asked holds now, and answers the next to come.
      await asker.holds;
      const next = copy(another(), 'next');
      await next.joined;
      expect(await next.sharing.ask(1)).toEqual({ by: 'asker', request: 1 });
      await next.sharing.leave();
      await asker.sharing.leave();
    });

    it('fails a request as unknown when the holder’s answer fails, and goes on answering', async () => {
      const another = await make();
      const holder = copy(another(), 'holder', async (request) => {
        if (request === 'bad') throw new Error('a secret the holder knows');
        return 'fine';
      });
      await holder.joined;
      const asker = copy(another(), 'asker');
      await asker.joined;
      await expectPortError(expect, () => asker.sharing.ask('bad'), 'unknown');
      expect(await asker.sharing.ask('good')).toBe('fine');
      await asker.sharing.leave();
      await holder.sharing.leave();
    });

    it('lets a copy that leaves join nothing more, and leave twice', async () => {
      const another = await make();
      const only = copy(another(), 'only');
      await only.joined;
      await only.sharing.leave();
      await only.sharing.leave();
      // The place is free again.
      const next = copy(another(), 'next');
      await next.joined;
      expect(next.holding()).toBe(true);
      await next.sharing.leave();
    });
  });
}
