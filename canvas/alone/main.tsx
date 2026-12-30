// The page itself without an engine, on made-up shops: `pnpm -C canvas alone` makes one file of it to try. What is
// changed in it stays in memory, and what only the engine can do says that the canvas has stopped.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { TooltipProvider, keepTheme } from '@canvas/design';
import '@canvas/design/styles.css';
import '@canvas/design/charts.css';
import '@dashboard-canvas/board/styles.css';
import '@dashboard-canvas/metrics/styles.css';
import '@dashboard-canvas/widgets/styles.css';
import '../src/canvas.css';
import wasm from '@dashboard-canvas/dash-page/module.wasm?url';
import charts from '@dashboard-canvas/dash-page/charts.wasm?url';
import { Editor } from '../src/Editor';
import { LiveDashboard } from '../src/live';
import { Numbers } from '../src/numbers';
import { Model } from './model';

let model: Model | undefined;
const numbers = new Numbers(async () => {
  const compile = async (url: string) =>
    WebAssembly.compile(await (await fetch(url)).arrayBuffer());
  const [module, drawing] = await Promise.all([compile(wasm), compile(charts)]);
  model ??= await Model.start(module);
  return { module, charts: drawing, data: model.data() };
});
const dashboard = new LiveDashboard('harbour-shops.dash', { title: 'Harbour shops', drafts: [] });
dashboard.onModel = numbers.take;
dashboard.onData = numbers.follows;

keepTheme();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider>
      <Editor dashboard={dashboard} numbers={numbers} />
    </TooltipProvider>
  </StrictMode>,
);
