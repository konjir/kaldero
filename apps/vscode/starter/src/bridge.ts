import { fromWire, toWire } from '@konjir/core';

// What crosses between the page and the extension is JSON-RPC, as it is across every boundary
// of the app. VS Code carries text and buffers between the two and loses anything else that
// holds bytes, so each message crosses as JSON with its byte arrays beside it as buffers.

/** A message, as it is posted. */
export interface Packed {
  readonly json: string;
  readonly bytes: readonly ArrayBuffer[];
}

/**
 * The method the page calls for what only its host can do: giving the person a file to keep.
 * The extension answers it itself. No method of the app has a name of this shape.
 */
export const HOST_SAVE_FILE = '$host/saveFile';

/** What the page sends with it. */
export interface SaveFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export function pack(message: unknown): Packed {
  const { json, bytes } = toWire(message);
  return { json, bytes: bytes.map((each) => each.slice().buffer) };
}

export const unpack = ({ json, bytes }: Packed): unknown =>
  fromWire(
    json,
    bytes.map((each) => new Uint8Array(each)),
  );

/** True for what has the shape of a posted message. What it holds is still unchecked. */
export function isPacked(posted: unknown): posted is Packed {
  if (typeof posted !== 'object' || posted === null) return false;
  const { json, bytes } = posted as Record<string, unknown>;
  return typeof json === 'string' && Array.isArray(bytes) && bytes.every((each) => each instanceof ArrayBuffer);
}
