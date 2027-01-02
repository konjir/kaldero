/** Small pieces of text about this machine alone. They are not part of the person's data, and never sync. */
export interface MachineNotes {
  /** The note under this name, or null. */
  read(name: string): Promise<string | null>;
  /** Replaces the note under this name. A name is lower-case words joined by hyphens. */
  write(name: string, text: string): Promise<void>;
}
