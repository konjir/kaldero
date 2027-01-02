import { PortError, type PortErrorCode } from '@konjir/core';

export interface Expectation {
  toBe(expected: unknown): void;
  toEqual(expected: unknown): void;
}

/**
 * The parts of a test runner a contract needs. Pass in the runner's own `describe`, `it` and
 * `expect`, so that the suites run wherever the adapter runs.
 */
export interface TestApi {
  describe(name: string, body: () => void): void;
  it(name: string, body: () => Promise<void>): void;
  expect(actual: unknown): Expectation;
}

/** Makes a new, empty adapter. Each test calls it once, so tests never share state. */
export type Factory<T> = () => T | Promise<T>;

/** Checks that the action fails with a PortError of the given code. */
export async function expectPortError(expect: TestApi['expect'], action: () => Promise<unknown>, code: PortErrorCode): Promise<void> {
  let thrown: unknown;
  try {
    await action();
  } catch (error) {
    thrown = error;
  }
  expect(thrown instanceof PortError ? thrown.code : thrown).toBe(code);
}
