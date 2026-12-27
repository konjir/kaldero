import { describe, expect, it } from 'bun:test';
import { createMutex } from '../src/index.ts';

describe('createMutex', () => {
  it('runs tasks one at a time, in order, and carries on after a failure', async () => {
    const oneAtATime = createMutex();
    const order: string[] = [];
    const slow = oneAtATime(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push('slow');
      return 1;
    });
    const failing = oneAtATime(async () => {
      order.push('failing');
      throw new Error('no');
    });
    const last = oneAtATime(async () => order.push('last'));
    expect(await slow).toBe(1);
    expect(failing).rejects.toThrow('no');
    await last;
    expect(order).toEqual(['slow', 'failing', 'last']);
  });
});
