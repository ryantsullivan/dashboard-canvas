// The module as a page loads it, held where the tests can reach it.
import wasm from '../dist/dash_page.wasm?url';
import { MetricsError } from '@canvas/design/metrics';
import { SentenceError, startPage, type PageModule } from '../js/index.ts';
import { measure } from './measure.ts';

const module = await WebAssembly.compileStreaming(fetch(wasm));

/** What a request to one of the two parts gives, as in the module's own JSON. */
function answer(page: PageModule, part: 'metrics' | 'sentences', name: string, args: unknown[]) {
  const all = page[part] as unknown as Record<string, (...args: unknown[]) => unknown>;
  try {
    return { ok: all[name]!(...args) };
  } catch (error) {
    if (error instanceof SentenceError) return { error: error.problem };
    if (error instanceof MetricsError && !error.fatal) return { error: error.problem };
    throw error;
  }
}

const held = { start: () => startPage(module), answer, measure: () => measure(wasm) };
declare global {
  interface Window {
    held: typeof held;
  }
}
window.held = held;
document.getElementById('state')!.textContent = 'Ready';
