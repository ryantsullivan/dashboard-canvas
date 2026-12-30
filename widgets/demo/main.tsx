// A made-up page of numbers, a table, filters and dates. The real metrics engine answers here, over made-up shops.
// `?show=states` has every widget in the states that a page seldom shows.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { TooltipProvider, keepTheme } from '@canvas/design';
import '@canvas/design/styles.css';
import '@dashboard-canvas/board/styles.css';
import '../src/widgets.css';
import './demo.css';
import { createMetrics } from '@canvas/design/metrics';
import { MODEL, tables } from './data.ts';
import wasm from './metrics.wasm?url';
import { Page } from './Page.tsx';
import { States } from './States.tsx';

async function start() {
  const metrics = await createMetrics(await WebAssembly.compileStreaming(fetch(wasm)));
  metrics.model(MODEL);
  for (const table of tables()) metrics.table(table);
  const isStates = new URLSearchParams(location.search).get('show') === 'states';
  keepTheme();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <TooltipProvider>
        {isStates ? <States metrics={metrics} /> : <Page metrics={metrics} />}
      </TooltipProvider>
    </StrictMode>,
  );
}
void start();
