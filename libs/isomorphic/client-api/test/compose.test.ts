import { anyone, bytes, defineModule, deviceOwner, listQuery, method, nobody, PortError, type ApiOf, type Caller } from '@konjir/core';
import { describe, expect, it } from 'bun:test';
import { z } from 'zod';
import { ApiError, compose, createClient, methodsOf } from '../src/index.ts';

interface Shelf {
  readonly titles: string[];
}
interface Clock {
  now(): number;
}
const admin: Caller = { id: 'admin', claims: { role: 'admin' } };

const books = defineModule({
  add: method({
    description: 'Adds a book.',
    input: z.strictObject({ title: z.string(), pages: z.number().optional() }),
    async run({ shelf }: { shelf: Shelf }, { title }) {
      shelf.titles.push(title);
      return shelf.titles.length;
    },
  }),
  list: method({
    description: 'Lists the books.',
    input: listQuery<{ title: string }>(),
    access: anyone,
    run: async ({ shelf }: { shelf: Shelf }, query) => shelf.titles.slice(0, query.limit),
  }),
  cover: method({
    description: 'Gives the size of a cover.',
    input: z.strictObject({ image: bytes }),
    run: async (_needs, { image }) => ({ size: image.byteLength, image }),
  }),
  burn: method({
    description: 'Removes every book.',
    input: z.strictObject({}),
    access: (caller) => caller.claims['role'] === 'admin',
    async run({ shelf, clock }: { shelf: Shelf; clock: Clock }, _input, caller) {
      shelf.titles.length = 0;
      return { by: caller.id, at: clock.now() };
    },
  }),
});

const trouble = defineModule({
  port: method({ description: 'Fails as a port does.', input: z.strictObject({}), run: () => Promise.reject(new PortError('unavailable', 'The disk is not there.')) }),
  text: method({ description: 'Rejects with what is not an error.', input: z.strictObject({}), run: () => Promise.reject('just a string') }),
  early: method({
    description: 'Throws before any promise.',
    input: z.strictObject({}),
    run() {
      throw new TypeError('thrown before any promise');
    },
  }),
});

const modules = { books, trouble };
type Api = ApiOf<typeof modules>;

function app() {
  const shelf: Shelf = { titles: [] };
  const handle = compose(modules, { shelf, clock: { now: () => 7 } });
  // The transport here is a copy, as a process boundary would make.
  const as = (caller: Caller): Api => createClient<Api>(async (name, input) => structuredClone(await handle(name, structuredClone(input), caller)));
  return { shelf, handle, as };
}

describe('modules behind one handler', () => {
  it('lists every method by the name it is called by', () => {
    expect(methodsOf(modules).map(({ name, description }) => [name, description])).toEqual([
      ['books.add', 'Adds a book.'],
      ['books.list', 'Lists the books.'],
      ['books.cover', 'Gives the size of a cover.'],
      ['books.burn', 'Removes every book.'],
      ['trouble.port', 'Fails as a port does.'],
      ['trouble.text', 'Rejects with what is not an error.'],
      ['trouble.early', 'Throws before any promise.'],
    ]);
  });

  it('gives the same answers through a transport as directly, bytes included', async () => {
    const { shelf, as } = app();
    const api = as(deviceOwner);
    expect(await api.books.add({ title: 'First' })).toBe(1);
    expect(await api.books.add({ title: 'Second', pages: 90 })).toBe(2);
    expect(shelf.titles).toEqual(['First', 'Second']);
    // Input with no required field may be left out.
    expect(await api.books.list()).toEqual(['First', 'Second']);
    expect(await api.books.list({ limit: 1 })).toEqual(['First']);
    const cover = await api.books.cover({ image: Uint8Array.of(1, 2, 3) });
    expect([cover.size, Array.from(cover.image)]).toEqual([3, [1, 2, 3]]);
  });

  it('gives a method what it needs, its input and who called', async () => {
    const { as } = app();
    expect(await as(admin).books.burn()).toEqual({ by: 'admin', at: 7 });
  });

  it('lets in only who a method allows: someone signed in, unless it says otherwise', async () => {
    const { shelf, handle } = app();
    expect(await handle('books.add', { title: 'Mine' }, nobody)).toEqual({ ok: false, error: { name: 'ApiError', code: 'not-signed-in', message: 'Sign in to do this.' } });
    expect(await handle('books.burn', {}, nobody)).toEqual({ ok: false, error: { name: 'ApiError', code: 'not-signed-in', message: 'Sign in to do this.' } });
    expect(await handle('books.burn', {}, deviceOwner)).toEqual({ ok: false, error: { name: 'ApiError', code: 'not-allowed', message: 'You may not do this.' } });
    expect(await handle('books.list', {}, nobody)).toEqual({ ok: true, value: [] });
    // Who may call is settled before the input is looked at, so a stranger learns nothing of it.
    expect(await handle('books.add', { wrong: true }, nobody)).toMatchObject({ error: { code: 'not-signed-in' } });
    expect(shelf.titles).toEqual([]);
  });

  it('brings a failure back with its kind, code and message, and no more', async () => {
    const { handle, as } = app();
    expect(await handle('trouble.port', {}, deviceOwner)).toEqual({ ok: false, error: { name: 'PortError', code: 'unavailable', message: 'The disk is not there.' } });
    const thrown = await as(deviceOwner).trouble.port().catch((error: unknown) => error);
    expect(thrown instanceof ApiError).toBe(true);
    expect([(thrown as ApiError).name, (thrown as ApiError).code, (thrown as ApiError).message]).toEqual(['PortError', 'unavailable', 'The disk is not there.']);
  });

  it('never throws, whatever a method throws', async () => {
    const { handle } = app();
    expect(await handle('trouble.text', {}, deviceOwner)).toEqual({ ok: false, error: { name: 'Error', code: null, message: 'Something went wrong.' } });
    expect(await handle('trouble.early', {}, deviceOwner)).toEqual({ ok: false, error: { name: 'TypeError', code: null, message: 'thrown before any promise' } });
  });

  it('runs nothing for a method it does not know', async () => {
    const { shelf, handle } = app();
    for (const name of ['books.drop', 'books', 'add', '', 'books.add.extra', '__proto__.toString', 'constructor.constructor', 'books.toString', 'toString', 42, null, undefined, ['books.add'], { method: 'books.add' }]) {
      expect(await handle(name, { title: 'x' }, deviceOwner)).toEqual({ ok: false, error: { name: 'ApiError', code: 'unknown-method', message: 'There is no such method.' } });
    }
    expect(shelf.titles).toEqual([]);
  });

  it('runs nothing when the input does not match, names the fields that are wrong and repeats nothing that was sent', async () => {
    const { shelf, handle } = app();
    const secret = 'what the person typed';
    for (const [input, fields] of [
      [{}, ': title'],
      [undefined, ': title'],
      [null, ': title'],
      [{ title: 5 }, ': title'],
      [{ title: 'ok', pages: secret }, ': pages'],
      [{ title: 5, pages: secret }, ': title, pages'],
      [{ title: 'ok', [secret]: true }, ''],
      [secret, ''],
      [[secret], ''],
      [5, ''],
    ] as const) {
      expect(await handle('books.add', input, deviceOwner)).toEqual({ ok: false, error: { name: 'ApiError', code: 'invalid-input', message: `The input of books.add is not valid${fields}.` } });
    }
    for (const input of [{ image: [1, 2, 3] }, { image: { byteLength: 3 } }, { image: secret }]) expect(await handle('books.cover', input, deviceOwner)).toMatchObject({ error: { code: 'invalid-input', message: 'The input of books.cover is not valid: image.' } });
    for (const input of [{ limit: '5' }, { unknown: 1 }, { orderBy: [{ field: 'title', direction: 'sideways' }] }]) expect(await handle('books.list', input, deviceOwner)).toMatchObject({ error: { code: 'invalid-input' } });
    expect(await handle('books.list', { limit: 5, after: 'x', where: { title: { startsWith: 'a' } }, orderBy: [{ field: 'title', direction: 'desc' }] }, deviceOwner)).toEqual({ ok: true, value: [] });
    expect(shelf.titles).toEqual([]);
  });

  it('is typed by its modules: a missing port, a method that is not there and input of the wrong shape do not compile', async () => {
    const shelf: Shelf = { titles: [] };
    // @ts-expect-error The methods need a clock too.
    compose(modules, { shelf });
    // @ts-expect-error The shelf is not a shelf.
    compose(modules, { shelf: { titles: 'none' }, clock: { now: () => 0 } });

    const api = app().as(deviceOwner);
    // @ts-expect-error There is no such method.
    expect(typeof api.books.drop).toBe('function');
    // @ts-expect-error A title is text.
    await expect(api.books.add({ title: 5 })).rejects.toMatchObject({ code: 'invalid-input' });
    // @ts-expect-error A book needs a title.
    await expect(api.books.add()).rejects.toMatchObject({ code: 'invalid-input' });
    const count: number = await api.books.add({ title: 'Typed' });
    expect(count).toBe(1);
  });

  it('gives a client that is never taken for a promise', async () => {
    const api = app().as(deviceOwner);
    expect(await Promise.resolve(api)).toBe(api);
    expect(await Promise.resolve(api.books)).toBe(api.books);
  });
});
