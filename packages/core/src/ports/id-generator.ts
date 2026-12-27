/** Makes IDs for records, changes and devices. */
export interface IdGenerator {
  /** A new ID that no other call, on this or any device, will return. Safe in a file name and a URL. */
  next(): string;
}
