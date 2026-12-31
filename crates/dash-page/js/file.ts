// The totals of a saved file, which answer there what the metrics engine answers in the canvas. The module is
// `@dashboard-canvas/dash-page/file.wasm`, made from `crates/dash-totals`.
import { MetricsError, type MetricProblem, type PageMetrics } from '@canvas/design/metrics';
import { json, sending, type Memory } from './memory.ts';

export type FileMetrics = Pick<PageMetrics, 'ask' | 'describe' | 'behind' | 'seek'>;

interface Exports extends Memory {
  open(ptr: number, len: number): bigint;
  call(page: number, ptr: number, len: number): bigint;
}

/**
 * Starts the module. What it gives opens a page of the file: its totals, and the rows of every ticked table, all of
 * them unpacked.
 */
export async function startFile(
  module: WebAssembly.Module,
): Promise<(totals: Uint8Array, rows?: Uint8Array[]) => FileMetrics> {
  const instance = await WebAssembly.instantiate(module, {});
  const exports = instance.exports as unknown as Exports;
  const { send } = sending(exports);
  const said = <T>(to: (ptr: number, len: number) => bigint, parts: Uint8Array[]): T => {
    const answer = send<T, MetricProblem>(to, parts);
    if ('error' in answer) throw new MetricsError(answer.error);
    return answer.ok;
  };
  return (totals, rows = []) => {
    const parts = [totals, ...rows].flatMap((part) => [
      new Uint8Array(Uint32Array.of(part.length).buffer),
      part,
    ]);
    const page = said<number>(exports.open, parts);
    const ask = <T>(request: object) =>
      said<T>((ptr, len) => exports.call(page, ptr, len), json(request));
    return {
      ask: (question) => ask({ op: 'ask', question }),
      describe: (metric) => ask({ op: 'describe', metric }),
      seek: (seek) => ask({ op: 'seek', ...seek }),
      behind: (behind) => ask({ op: 'behind', behind }),
    };
  };
}
