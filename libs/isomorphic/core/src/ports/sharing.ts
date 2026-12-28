/** Answers what another copy asked. What it is asked and what it answers are plain data, which may hold bytes. */
export type Answer = (request: unknown) => Promise<unknown>;

/**
 * How the copies of an app that run on one device at the same time share its data, when only
 * one of them can hold it: the tabs of a browser, or the processes on a machine. One copy
 * holds the data and answers for all. The others ask it. When it goes, another takes its place.
 */
export interface Sharing {
  /**
   * Joins the copies, and resolves once this copy knows whether it holds. If it does, now or
   * later when the holder before it has gone, `hold` is called, once, and what it returns
   * answers the other copies from then on.
   */
  join(hold: () => Answer): Promise<void>;
  /**
   * Asks the holder, for a copy that doesn't hold. Fails as `unavailable` when the holder goes
   * before it answers, since nobody can then say what it did, and as `unknown` when the
   * holder's answer failed.
   */
  ask(request: unknown): Promise<unknown>;
  /** Leaves. If this copy held, another takes over. */
  leave(): Promise<void>;
}
