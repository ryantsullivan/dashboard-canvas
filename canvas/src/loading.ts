// What the numbers of a dashboard need from the engine: the module that works them out, and the model with its tables.
import wasm from '@dashboard-canvas/dash-page/module.wasm?url';
import charts from '@dashboard-canvas/dash-page/charts.wasm?url';
import type { Data } from './numbers';

const FAILED = 'The numbers could not be loaded.';

/** Null where the dashboard has no data yet. */
export async function openNumbers(
  path: string,
  /** The page that the AI looks at gets the data in another way. */
  ask = () => fetch(`/api/dashboard/data?${new URLSearchParams({ path })}`, { cache: 'no-store' }),
): Promise<{ module: WebAssembly.Module; charts: WebAssembly.Module; data: Data } | null> {
  const [answer, code, draws] = await Promise.all([ask(), fetch(wasm), fetch(charts)]).catch(() => {
    throw new Error(FAILED);
  });
  if (answer.status === 404) return null;
  if (!answer.ok) throw new Error((await answer.text()) || FAILED);
  if (!code.ok || !draws.ok) throw new Error(FAILED);
  const [module, drawing, data] = await Promise.all([
    WebAssembly.compileStreaming(code),
    WebAssembly.compileStreaming(draws),
    answer.json() as Promise<Data>,
  ]);
  return { module, charts: drawing, data };
}
