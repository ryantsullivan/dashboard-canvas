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

/** Sends bytes to one function of an instance, and reads what it answers. */
export function sending(
  exports: Memory,
): <T, P>(to: (ptr: number, len: number) => bigint, parts: Uint8Array[]) => Answer<T, P> {
  let dead = false;
  const stopped = () =>
    new MetricsError(
      { code: 'unsupported', message: 'The numbers stopped. Load the page again.' },
      true,
    );
  return <T, P>(to: (ptr: number, len: number) => bigint, parts: Uint8Array[]) => {
    if (dead) throw stopped();
    try {
      const length = parts.reduce((sum, part) => sum + part.length, 0);
      const ptr = exports.alloc(length) >>> 0;
      const memory = new Uint8Array(exports.memory.buffer, ptr, length);
      let next = 0;
      for (const part of parts) {
        memory.set(part, next);
        next += part.length;
      }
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
}
