import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  PropertyGroup,
  PropertyRow,
  Select,
  Toolbar,
  ToolbarButton,
  TooltipProvider,
  keepTheme,
  offer,
  type Command,
} from '@canvas/design';
import { ChartColumn, Copy, Sigma, Table, Trash2 } from '@canvas/design/icons';
import '@canvas/design/styles.css';
import '../src/canvas.css';
import './demo.css';
import { Frame, useOpenPage, type Selected } from '../src/Frame';
import { MadeUp } from './MadeUp';

const asked = new URLSearchParams(location.search);
const dashboard = new MadeUp({
  ...(asked.has('empty') && {
    empty: true,
    threads: [],
    suggestions: [],
    pages: [{ id: 'overview', title: 'Page 1' }],
  }),
  ...(asked.has('offline') && { connection: 'offline', saved: false, hears: false }),
  ...(asked.has('working') && {
    claude: { status: 'Reading the costs', place: { page: 'costs' } },
  }),
  ...(asked.has('long') && { title: 'Everything the harbour shops sold, '.repeat(5) }),
});
// For the tests, which change it as Claude would.
Object.assign(window, { dashboard });

/** The frame with boxes for widgets, as the editor will use it. */
function Demo() {
  const opened = useOpenPage(dashboard);
  const [picked, setPicked] = useState<string | null>(null);
  const [ran, setRan] = useState('nothing');
  const [sort, setSort] = useState('largest');
  const [showsModel, setShowsModel] = useState(false);
  const command = (id: string, title: string, group: string, icon: Command['icon']): Command => ({
    ...offer(id, title, () => setRan(title), { icon }),
    group,
  });
  const inserts = [
    command('chart', 'Chart', 'Insert', <ChartColumn size={16} />),
    command('number', 'Big number', 'Insert', <Sigma size={16} />),
    command('table', 'Table', 'Insert', <Table size={16} />),
  ];
  const widget = dashboard.widgets.find((one) => one.id === picked);
  const selected: Selected | null = widget
    ? {
        name: widget.title,
        place: { widget: widget.id },
        groups: [[command('copy', 'Copy', 'Edit', <Copy size={16} />)]],
        remove: command('delete', 'Delete', 'Edit', <Trash2 size={16} />),
        details: (
          <PropertyGroup label="Order">
            <PropertyRow label="Sort by">
              <Select
                label="Sort by"
                value={sort}
                options={[
                  ['largest', 'Largest first'],
                  ['name', 'Name'],
                ]}
                onChange={setSort}
              />
            </PropertyRow>
          </PropertyGroup>
        ),
      }
    : null;
  return (
    <Frame
      dashboard={dashboard}
      opened={opened}
      selected={selected}
      onPress={({ target }) =>
        setPicked(target.closest<HTMLElement>('[data-widget]')?.dataset.widget ?? null)
      }
      onShow={({ widget }) => setPicked(widget ?? null)}
      inserts={inserts}
      formats={[
        {
          id: 'html',
          title: 'HTML file',
          what: 'HTML file',
          make: async () => ({
            file: 'build/harbour-shops.html',
            content: new Blob(['<!doctype html>']),
            looks: [],
          }),
        },
      ]}
      dataModel={{
        open: showsModel,
        onOpen: setShowsModel,
        content: () => <p className="demo-model">Two tables: Sales and Shops.</p>,
      }}
    >
      {({ page, comment, ask }) => (
        <div className="demo-page" onClick={(e) => e.target === e.currentTarget && setPicked(null)}>
          {dashboard.widgets
            .filter((one) => one.page === page)
            .map((one) => (
              <div key={one.id} className="demo-widget" data-picked={one.id === picked}>
                <button type="button" data-widget={one.id} onClick={() => setPicked(one.id)}>
                  {one.title}
                </button>
                {one.id === picked && (
                  <Toolbar aria-label="This widget">
                    {[comment, ask].map((c) => (
                      <ToolbarButton
                        key={c.id}
                        label={c.title}
                        shortcut={c.keys}
                        tone={c.id === 'ask' ? 'claude' : undefined}
                        onClick={c.run}
                      >
                        {c.icon}
                      </ToolbarButton>
                    ))}
                  </Toolbar>
                )}
              </div>
            ))}
          <p className="dc-sr-only">Last done: {ran}</p>
        </div>
      )}
    </Frame>
  );
}

keepTheme();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider>
      <Demo />
    </TooltipProvider>
  </StrictMode>,
);
