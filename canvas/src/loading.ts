// What the numbers of a dashboard need from the engine: the module that works them out, and the model with its tables.
import wasm from '@dashboard-canvas/dash-page/module.wasm?url';
import charts from '@dashboard-canvas/dash-page/charts.wasm?url';
import type { Data, Rows } from './numbers';

const FAILED = 'The numbers could not be loaded.';

/** Null where the dashboard has no data yet. */
export async function openNumbers(
  path: string,
  /** The page that the AI looks at gets the data in another way. */
  ask = () => fetch(`/api/dashboard/data?${new URLSearchParams({ path })}`, { cache: 'no-store' }),
): Promise<{
  module: WebAssembly.Module;
  charts: WebAssembly.Module;
  data: Data;
  rows?: Rows;
} | null> {
  const [answer, code, draws] = await Promise.all([ask(), fetch(wasm), fetch(charts)]).catch(() => {
    throw new Error(FAILED);
  });
  if (answer.status === 404) return null;
  if (!answer.ok) throw new Error((await answer.text()) || FAILED);
  if (!code.ok || !draws.ok || !answer.body) throw new Error(FAILED);
  const isJson = answer.headers.get('content-type')?.includes('json');
  const [module, drawing, rest] = await Promise.all([
    WebAssembly.compileStreaming(code),
    WebAssembly.compileStreaming(draws),
    isJson ? answer.json().then((data: Data) => ({ data })) : inParts(answer.body),
  ]);
  return { module, charts: drawing, ...rest };
}

/** The data as `data_of` in `requests.rs` writes it. The rows are read when somebody takes them, table by table. */
async function inParts(body: ReadableStream<Uint8Array>): Promise<{ data: Data; rows: Rows }> {
  const reader = body.getReader();
  let left: Uint8Array = new Uint8Array();
  async function* next(length: number): AsyncGenerator<Uint8Array, void, void> {
    while (length > 0) {
      if (!left.length) {
        const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (done || !value) throw new Error(FAILED);
        left = value;
      }
      const own = left.subarray(0, length);
      left = left.subarray(own.length);
      length -= own.length;
      yield own;
    }
  }
  const whole = async (length: number) => {
    const all = new Uint8Array(length);
    let at = 0;
    for await (const part of next(length)) {
      all.set(part, at);
      at += part.length;
    }
    return all;
  };
  const length = new DataView((await whole(4)).buffer).getUint32(0, true);
  const data = JSON.parse(new TextDecoder().decode(await whole(length))) as Data;
  return { data, rows: { next, stop: () => void reader.cancel().catch(() => {}) } };
}
