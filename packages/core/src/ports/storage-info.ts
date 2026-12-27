export interface StorageEstimate {
  /** Whether the platform has promised to keep this app's data until the person removes it. */
  readonly persistent: boolean;
  /** Bytes this app's data takes, or null when the platform doesn't say. */
  readonly usedBytes: number | null;
  /** Bytes still free for this app, or null when the platform doesn't say. */
  readonly availableBytes: number | null;
}

/** What the platform says about the space this app's data lives in. */
export interface StorageInfo {
  estimate(): Promise<StorageEstimate>;
  /**
   * Asks the platform to keep the data until the person removes it, and returns whether it
   * agreed. A browser may ask the person, or decide by itself. Asking again is harmless.
   */
  persist(): Promise<boolean>;
}
