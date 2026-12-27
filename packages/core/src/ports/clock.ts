/** Wall-clock time. A device's clock can be wrong or move backwards; the sync engine allows for that. */
export interface Clock {
  /** Milliseconds since the Unix epoch, as a whole number. */
  now(): number;
}
