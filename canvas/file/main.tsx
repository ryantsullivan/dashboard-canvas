// A dashboard as one file. `pnpm canvas` builds this page into canvas/dist/file.html, and saving puts the content and the
// totals in. It opens from a disk, without a server or a network.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@canvas/design/styles.css';
import '@canvas/design/charts.css';
import '@dashboard-canvas/board/styles.css';
import '@dashboard-canvas/widgets/styles.css';
import '../src/canvas.css';
import './file.css';
import { TooltipProvider, printsLight } from '@canvas/design';
import { startFile } from '@dashboard-canvas/dash-page/file';
import { Numbers } from '../src/numbers';
import type { Content } from './content';
import { FileView } from './FileView';

/** The file as it was opened, before anything is drawn in it. A copy is made from it. */
const html = `<!doctype html>\n${document.documentElement.outerHTML}\n`;
const root = document.getElementById('root')!;

/** What was compressed into an element of the page. */
function unpacked(element: Element): Response {
  const bytes = Uint8Array.from(atob(element.textContent.trim()), (letter) => letter.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')));
}
const parts = (of: string) => [...document.querySelectorAll(`[data-part="${of}"]`)].map(unpacked);
const bytesOf = (all: Response[]) =>
  Promise.all(all.map(async (one) => new Uint8Array(await one.arrayBuffer())));

async function open() {
  const compiled = async (id: string) =>
    WebAssembly.compile(await unpacked(document.getElementById(id)!).arrayBuffer());
  const [module, charts, content, totals, rows] = await Promise.all([
    compiled('module'),
    compiled('charts'),
    parts('content')[0]!.json() as Promise<Content>,
    bytesOf(parts('totals')),
    bytesOf(parts('rows')),
  ]);
  const numbers = new Numbers(async () => {
    const openPage = await startFile(module);
    const at = (page: string) => content.pages.findIndex(({ id }) => id === page);
    return { saved: content.saved, charts, metrics: (page) => openPage(totals[at(page)]!, rows) };
  });
  createRoot(root).render(
    <StrictMode>
      <TooltipProvider>
        <FileView content={content} numbers={numbers} html={html} />
      </TooltipProvider>
    </StrictMode>,
  );
}

printsLight();
open().catch((why: unknown) => {
  console.error(why);
  const says = document.createElement('p');
  says.className = 'db-file-says';
  says.setAttribute('role', 'alert');
  says.textContent = 'This browser cannot open the dashboard. Try another one, or a newer one.';
  root.replaceChildren(says);
});
