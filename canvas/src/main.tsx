import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { TooltipProvider, keepTheme, printsLight } from '@canvas/design';
import '@canvas/design/styles.css';
import '@canvas/design/charts.css';
import '@dashboard-canvas/board/styles.css';
import '@dashboard-canvas/metrics/styles.css';
import '@dashboard-canvas/widgets/styles.css';
import './canvas.css';
import { htmlFile } from '../file/Saving';
import { changedCopy } from '../file/TakeIn';
import { Editor } from './Editor';
import { LiveDashboard } from './live';
import { openNumbers } from './loading';
import { Numbers } from './numbers';
import { Unopened, look } from './Unopened';

const element = document.getElementById('root')!;

async function open(path: string | null) {
  const root = createRoot(element);
  // The page of all files belongs to the engine.
  if (!path) return location.replace('/k/home/?kind=dashboard');
  const found = await look(path);
  if (found.is !== 'here')
    return root.render(
      <StrictMode>
        <Unopened path={path} found={found} />
      </StrictMode>,
    );
  document.title = found.title;
  const dashboard = new LiveDashboard(path, found);
  const numbers = new Numbers(() => openNumbers(path));
  dashboard.onData = numbers.follows;
  dashboard.onModel = numbers.take;
  const formats = [htmlFile(dashboard, numbers), changedCopy(dashboard)];
  root.render(
    <StrictMode>
      <TooltipProvider>
        <Editor dashboard={dashboard} numbers={numbers} formats={formats} />
      </TooltipProvider>
    </StrictMode>,
  );
}

keepTheme();
printsLight();
const asked = new URLSearchParams(location.search);
if (asked.has('see'))
  void import('./see').then(({ see }) => see(asked.get('dashboard') ?? '', element));
else void open(asked.get('dashboard'));
