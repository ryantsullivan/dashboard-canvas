// A made-up page for the menus of a metric. The list on the left stands under made-up pages, as it will in the canvas,
// and every number in the middle comes from the real metrics engine.
import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Rail, SidePanel, TooltipProvider, keepTheme } from '@canvas/design';
import { Plus, Undo2 } from '@canvas/design/icons';
import '@canvas/design/styles.css';
import { createMetrics, type MetricFormat, type PageMetrics } from '@canvas/design/metrics';
import type { ModelEdit } from '@canvas/design/model';
import { nameText, numberText } from '@dashboard-canvas/widgets';
import wasm from '../../widgets/demo/metrics.wasm?url';
import {
  About,
  ColumnPanel,
  DataList,
  Field,
  FinderButton,
  InputPanel,
  Metric,
  ScenarioPanel,
  draggedIn,
  isDragged,
  metricLabel,
  placeSections,
  type Placeable,
} from '../src/index.ts';
import '../src/metrics.css';
import { MODEL, tables } from './data.ts';
import './demo.css';
import { changed, viewOf } from './model.ts';

const DATA = tables();

function Page({ engine }: { engine: PageMetrics }) {
  const [past, setPast] = useState([MODEL]);
  const model = past[0]!;
  const [open, setOpen] = useState<string | null>('metric revenue');
  const [fresh, setFresh] = useState(false);
  const [placed, setPlaced] = useState<string[]>([]);
  const { view, about } = useMemo(() => {
    const links = engine.model(model);
    const view = viewOf(model, engine);
    return { view, about: new About(engine, view, DATA, undefined, links) };
  }, [engine, model]);
  const edit = (edits: ModelEdit[]) => {
    const next = changed(model, edits, engine);
    if (next !== model) setPast([next, ...past]);
  };
  const place = (one: Placeable | null) =>
    one && setPlaced([...placed, Object.values(one)[0] as string]);
  const isEditable = new URLSearchParams(location.search).get('show') !== 'read';

  return (
    <div className="page">
      <Rail side="left" label="Pages and data">
        <nav className="pages" aria-label="Pages">
          <a href="#shops" aria-current="page">
            Shops
          </a>
          <a href="#targets">Targets</a>
        </nav>
        <DataList
          view={view}
          about={about}
          editable={isEditable}
          {...(open && { open })}
          onOpen={(key, isFresh) => {
            setOpen(key);
            setFresh(!!isFresh);
          }}
          onEdit={edit}
          onPlace={place}
        />
      </Rail>
      <main
        onDragOver={(e) => isDragged(e.dataTransfer) && e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          place(draggedIn(e.dataTransfer));
        }}
      >
        <header>
          <h1>Harbour shops</h1>
          <FinderButton
            name="Insert"
            sections={placeSections(about, place)}
            trigger={
              <Button size="sm">
                <Plus size={16} aria-hidden="true" />
                Insert
              </Button>
            }
          />
          <Button size="sm" disabled={past.length < 2} onClick={() => setPast(past.slice(1))}>
            <Undo2 size={16} aria-hidden="true" />
            Undo
          </Button>
        </header>
        <Numbers about={about} />
        {placed.length > 0 && <p>On the page: {placed.join(', ')}</p>}
      </main>
      <SidePanel
        id="metric"
        className="side"
        mode="panel"
        title={open ? open.charAt(0).toUpperCase() + open.slice(1).split(' ')[0] : ''}
        open={!!open}
        onClose={() => setOpen(null)}
      >
        {open?.startsWith('field ') && (
          <Field
            view={view}
            about={about}
            open={open}
            isFresh={fresh}
            editable={isEditable}
            onEdit={edit}
            onOpen={setOpen}
            onClose={() => setOpen(null)}
          />
        )}
        {open?.startsWith('in ') && (
          <ColumnPanel
            key={open}
            view={view}
            about={about}
            open={open}
            editable={isEditable}
            onEdit={edit}
            onOpen={setOpen}
          />
        )}
        {(['input ', 'scenario '] as const).map((sort) => {
          const Panel = sort === 'input ' ? InputPanel : ScenarioPanel;
          return (
            open?.startsWith(sort) && (
              <Panel
                key={open}
                view={view}
                about={about}
                open={open}
                isFresh={fresh}
                editable={isEditable}
                onEdit={edit}
                onOpen={setOpen}
                onClose={() => setOpen(null)}
              />
            )
          );
        })}
        {open?.startsWith('metric ') && (
          <Metric
            view={view}
            about={about}
            open={open}
            editable={isEditable}
            onEdit={edit}
            onOpen={setOpen}
          />
        )}
      </SidePanel>
    </div>
  );
}

/** Every metric in the last whole year, so that a change shows wherever it counts. */
function Numbers({ about }: { about: About }) {
  return (
    <dl>
      {about.known.metrics.map((metric) => {
        let text: string;
        try {
          const { rows } = about.engine.ask({
            metrics: [metric.name],
            by: ['Calendar[Year]'],
            where: ['Calendar[Year] = 2026'],
          });
          const value = rows[0]?.[1] ?? null;
          text =
            typeof value === 'number'
              ? numberText(value, metric.format as MetricFormat | undefined)
              : nameText(value);
        } catch (failed) {
          text = (failed as Error).message;
        }
        return (
          <div key={metric.name} data-metric={metric.name}>
            <dt>{metricLabel(metric)}</dt>
            <dd>{text}</dd>
          </div>
        );
      })}
    </dl>
  );
}

async function start() {
  const engine = await createMetrics(await WebAssembly.compileStreaming(fetch(wasm)));
  engine.model(MODEL);
  for (const table of DATA) engine.table(table);
  keepTheme();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <TooltipProvider>
        <Page engine={engine} />
      </TooltipProvider>
    </StrictMode>,
  );
}
void start();
