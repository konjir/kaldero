import { PortError, type PortErrorCode } from '@starter/core';

export interface Expectation {
  toBe(expected: unknown): void;
  toEqual(expected: unknown): void;
}

/**
 * The parts of a test runner a contract needs. Pass in the runner's own `describe`, `it` and
 * `expect` (from `bun:test`, Vitest or any other with the same shape), so that the suites run
 * wherever the adapter runs.
 */
export interface TestApi {
  describe(name: string, body: () => void): void;
  it(name: string, body: () => Promise<void>): void;
  expect(actual: unknown): Expectation;
}

/** Makes a new, empty adapter. Each test calls it once, so tests never share state. */
export type Factory<T> = () => T | Promise<T>;

export function bytes(...values: number[]): Uint8Array {
  return Uint8Array.from(values);
}

/** Bytes as a plain array, so that a Node Buffer and a Uint8Array with the same contents compare equal. */
export function plain(value: Uint8Array | null): number[] | null {
  return value === null ? null : Array.from(value);
}

export async function collect<T>(items: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const item of items) all.push(item);
  return all;
}

/** Checks that the action fails with a PortError of the given code. */
export async function expectPortError(expect: TestApi['expect'], action: () => Promise<unknown>, code: PortErrorCode): Promise<void> {
  let thrown: unknown;
  try {
    await action();
  } catch (error) {
    thrown = error;
  }
  expect(thrown instanceof PortError).toBe(true);
  expect((thrown as PortError).code).toBe(code);
}
