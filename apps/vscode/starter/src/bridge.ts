import { fromWire, toWire } from '@starter/core';

// What crosses between the page and the extension. VS Code carries text and buffers between
// them and loses anything else that holds bytes, so plain data crosses as JSON with its byte
// arrays beside it as buffers.

/** Plain data, as it is posted. */
export interface Packed {
  readonly json: string;
  readonly bytes: readonly ArrayBuffer[];
}

/** What the page posts. `to` says who answers: the app's API, or VS Code as the page's host. */
export interface Asked extends Packed {
  /** Chosen by the page, and returned with the answer. */
  readonly id: number;
  readonly to: 'api' | 'host';
}

/** The extension's answer to what was asked with the same `id`. */
export interface Answered extends Packed {
  readonly id: number;
}

/** What the page asks of the host: to give the person a file to keep. */
export interface SaveFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

export function pack(value: unknown): Packed {
  const { json, bytes } = toWire(value);
  return { json, bytes: bytes.map((each) => each.slice().buffer) };
}

export const unpack = ({ json, bytes }: Packed): unknown =>
  fromWire(
    json,
    bytes.map((each) => new Uint8Array(each)),
  );

const isPacked = (message: unknown): message is { id: number; to?: unknown } & Packed => {
  if (typeof message !== 'object' || message === null) return false;
  const { id, json, bytes } = message as Record<string, unknown>;
  return typeof id === 'number' && typeof json === 'string' && Array.isArray(bytes) && bytes.every((each) => each instanceof ArrayBuffer);
};

/** True for a message with the shape of something asked. What it holds is still unchecked. */
export const isAsked = (message: unknown): message is Asked => isPacked(message) && (message.to === 'api' || message.to === 'host');

/** True for a message with the shape of an answer. */
export const isAnswered = (message: unknown): message is Answered => isPacked(message);
