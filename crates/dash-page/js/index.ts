// The sentence of a widget and the metrics engine, in the page. Both are in one WebAssembly module, which is
// `@dashboard-canvas/dash-page/module.wasm`. README.md says how a page loads it.
import {
  MetricsError,
  type MetricArrays,
  type MetricLink,
  type MetricProblem,
  type PageMetrics,
} from '@canvas/design/metrics';
import { json, sending, type Answer, type Memory } from './memory.ts';
import { SentenceError, type SentenceProblem, type Sentences } from './sentence.ts';

export * from './sentence.ts';

/** One model with its tables, and the sentences that speak of them. */
export interface PageModule {
  /** Give it the model and the tables. The sentences know them from then on. */
  metrics: PageMetrics;
  sentences: Sentences;
  /**
   * Takes a table as the bytes that `metrics.load` makes, while they come. There are `length` of them. Ask nothing until it is
   * done.
   */
  take: (length: number, parts: AsyncIterable<Uint8Array>) => Promise<MetricLink[]>;
}

interface Exports extends Memory {
  call(ptr: number, len: number): bigint;
  load(ptr: number, len: number): bigint;
  sentence(ptr: number, len: number): bigint;
}

/** Start the module. Compile it once, and start one for each model. */
export async function startPage(module: WebAssembly.Module): Promise<PageModule> {
  const instance = await WebAssembly.instantiate(module, {});
  const exports = instance.exports as unknown as Exports;

  const { send, sendAll } = sending(exports);
  const said = <T>(answer: Answer<T, MetricProblem>): T => {
    if ('error' in answer) throw new MetricsError(answer.error);
    return answer.ok;
  };
  const counted = <T>(to: 'call' | 'load', parts: Uint8Array[]): T =>
    said(send(exports[to], parts));
  const ask = <T>(request: object) => counted<T>('call', json(request));
  const say = <T>(request: object): T => {
    const answer = send<T, SentenceProblem>(exports.sentence, json(request));
    if ('error' in answer) throw new SentenceError(answer.error);
    return answer.ok;
  };

  return {
    // As in `createMetrics` of canvas-design, which takes no instance that somebody else has.
    metrics: {
      model: (text) => ask({ op: 'model', text }),
      table: (table) => ask({ op: 'table', table }),
      load: (table) => counted('load', bytes(table)),
      drop: (name) => ask({ op: 'drop', name }),
      dates: () => ask({ op: 'dates' }),
      wrongDates: () => ask({ op: 'wrong_dates' }),
      wrongFields: () => ask({ op: 'wrong_fields' }),
      ask: (question) => ask({ op: 'ask', question }),
      check: () => ask({ op: 'check' }),
      behind: (behind) => ask({ op: 'behind', behind }),
      seek: (seek) => ask({ op: 'seek', ...seek }),
      describe: (metric) => ask({ op: 'describe', metric }),
      read: (line) => ask({ op: 'read', line }),
      write: (parts) => ask({ op: 'write', parts }),
    },
    sentences: {
      read: (text) => say({ op: 'read', text }),
      write: (sentence) => say({ op: 'write', sentence }),
      change: (text, change) => say({ op: 'change', text, change }),
      pictures: (text) => say({ op: 'pictures', text }),
      draw: (text) => say({ op: 'draw', text }),
      said: (text) => say({ op: 'said', text }),
      list: () => say({ op: 'list' }),
    },
    take: async (length, parts) => said(await sendAll(exports.load, length, parts)),
  };
}

function bytes(table: MetricArrays): Uint8Array[] {
  const raw = (values: ArrayBufferView) =>
    new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  const type = (values: MetricArrays['columns'][number]['values']) => {
    if (values instanceof Float64Array) return 'f64';
    if (values instanceof BigInt64Array) return 'i64';
    if (values instanceof Int32Array) return 'i32';
    return values instanceof Uint8Array ? 'bool' : 'text';
  };
  const parts: Uint8Array[] = [];
  const columns = table.columns.map(({ name, kind, places, values, words, blank }) => {
    parts.push(raw(values));
    if (blank) parts.push(raw(blank));
    return { name, kind, places, values: type(values), words, blank: blank !== undefined };
  });
  const head = new TextEncoder().encode(
    JSON.stringify({ name: table.name, rows: table.rows, columns }),
  );
  return [new Uint8Array(Uint32Array.of(head.length).buffer), head, ...parts];
}
