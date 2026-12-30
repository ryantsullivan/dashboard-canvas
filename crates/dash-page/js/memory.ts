// How a page and a module hand each other text and bytes, as `src/wasm.rs` says.
import { MetricsError } from '@canvas/design/metrics';

export interface Memory {
  memory: WebAssembly.Memory;
  alloc(len: number): number;
  dealloc(ptr: number, len: number): void;
}

export type Answer<T, P> = { ok: T } | { error: P };

export const json = (request: object): Uint8Array[] => [
  new TextEncoder().encode(JSON.stringify(request)),
];

type To = (ptr: number, len: number) => bigint;

export interface Sending {
  /** Sends bytes to one function of an instance, and reads what it answers. */
  send: <T, P>(to: To, parts: Uint8Array[]) => Answer<T, P>;
  /** The same for `length` bytes that come one after the other, without a second copy of them. Send nothing else meanwhile. */
  sendAll: <T, P>(
    to: To,
    length: number,
    parts: AsyncIterable<Uint8Array>,
  ) => Promise<Answer<T, P>>;
}

/** A module that stops while it holds or wants more than this, in bytes, most likely had too little memory. */
const MUCH = 500_000_000;

export function sending(exports: Memory): Sending {
  let dead = false;
  const stopped = (more = 0) =>
    new MetricsError(
      {
        code: 'unsupported',
        message:
          exports.memory.buffer.byteLength + more > MUCH
            ? 'The data is too large for this browser. Use files with fewer columns, a shorter period or totals.'
            : 'The numbers stopped. Load the page again.',
      },
      true,
    );
  const make = (length: number): number => {
    if (dead) throw stopped();
    try {
      return exports.alloc(length) >>> 0;
    } catch {
      dead = true;
      throw stopped(length);
    }
  };
  const ask = <T, P>(to: To, ptr: number, length: number): Answer<T, P> => {
    try {
      const packed = BigInt.asUintN(64, to(ptr, length));
      exports.dealloc(ptr, length);
      const at = Number(packed >> 32n);
      const len = Number(packed & 0xffffffffn);
      const text = new TextDecoder().decode(new Uint8Array(exports.memory.buffer, at, len));
      exports.dealloc(at, len);
      return JSON.parse(text) as Answer<T, P>;
    } catch {
      // A failure inside the module ends the instance: its memory can no longer be trusted.
      dead = true;
      throw stopped();
    }
  };
  const put = (part: Uint8Array, at: number) =>
    new Uint8Array(exports.memory.buffer, at, part.length).set(part);
  return {
    send: (to, parts) => {
      const length = parts.reduce((sum, part) => sum + part.length, 0);
      const ptr = make(length);
      let next = ptr;
      for (const part of parts) {
        put(part, next);
        next += part.length;
      }
      return ask(to, ptr, length);
    },
    sendAll: async (to, length, parts) => {
      const ptr = make(length);
      let next = ptr;
      for await (const part of parts) {
        if (next + part.length > ptr + length) throw new RangeError('More came than was said.');
        put(part, next);
        next += part.length;
      }
      if (next !== ptr + length) throw new RangeError('Less came than was said.');
      return ask(to, ptr, length);
    },
  };
}
