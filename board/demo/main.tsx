// A made-up page of twelve widgets, to try the board on and to measure it. Its charts have about as many shapes
// as real ones, and its numbers mean nothing.
import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  CanvasShell,
  CommandMenu,
  ShortcutSheet,
  TooltipProvider,
  keepTheme,
  useCommandKeys,
} from '@canvas/design';
import '@canvas/design/styles.css';
import '../src/board.css';
import './demo.css';
import { BOARD_KEYS, Board, Edits, useBoard, type Widget } from '../src';

interface Shown extends Widget {
  kind: 'number' | 'lines' | 'bars' | 'table';
}

const at = (id: string, name: string, kind: Shown['kind'], place: number[]): Shown => {
  const [x, y, w, h] = place as [number, number, number, number];
  return { id, name, kind, place: { x, y, w, h } };
};

const PAGE: Shown[] = [
  at('sales', 'Sales', 'number', [0, 0, 12, 7]),
  at('orders', 'Orders', 'number', [12, 0, 12, 7]),
  at('basket', 'Average basket', 'number', [24, 0, 12, 7]),
  at('returns', 'Returns', 'number', [36, 0, 12, 7]),
  at('months', 'Sales by month', 'lines', [0, 7, 32, 20]),
  at('regions', 'Sales by region', 'bars', [32, 7, 16, 20]),
  at('shops', 'Shops', 'table', [0, 27, 24, 22]),
  at('hours', 'Orders by hour', 'bars', [24, 27, 24, 11]),
  at('weather', 'Visits and rain', 'lines', [24, 38, 24, 11]),
  at('stock', 'Stock', 'lines', [0, 49, 16, 16]),
  at('staff', 'Hours worked', 'bars', [16, 49, 16, 16]),
  at('best', 'Best sellers', 'table', [32, 49, 16, 16]),
];

const wave = (seed: number, i: number) =>
  50 + 28 * Math.sin((i + seed) / 5) + 14 * Math.sin((i * seed) / 3);

function Lines({ seed }: { seed: number }) {
  const lines = [1, 2, 3].map((n) =>
    Array.from({ length: 120 }, (_, i) => `${i * 5},${(wave(seed + n, i) + n * 22).toFixed(1)}`),
  );
  return (
    <svg viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden="true">
      {[40, 80, 120, 160].map((y) => (
        <line key={y} x1="0" x2="600" y1={y} y2={y} className="grid" />
      ))}
      {lines.map((points, n) => (
        <g key={n} className={`series-${n + 1}`}>
          <polyline points={points.join(' ')} />
          {points
            .filter((_, i) => i % 4 === 0)
            .map((p) => {
              const [cx, cy] = p.split(',');
              return <circle key={p} cx={cx} cy={cy} r="2" />;
            })}
        </g>
      ))}
    </svg>
  );
}

function Bars({ seed }: { seed: number }) {
  const [on, setOn] = useState<number>();
  return (
    <svg viewBox="0 0 600 200" preserveAspectRatio="none" aria-hidden="true">
      {Array.from({ length: 48 }, (_, i) => {
        const high = wave(seed, i) * 1.8;
        return (
          <rect
            key={i}
            x={i * 12.5}
            y={200 - high}
            width="9"
            height={high}
            className={on === i ? 'on' : ''}
            onClick={() => setOn(i)}
          />
        );
      })}
    </svg>
  );
}

function Table({ seed }: { seed: number }) {
  return (
    <table>
      <thead>
        <tr>
          <th>Shop</th>
          <th>Sales</th>
          <th>Orders</th>
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: 40 }, (_, i) => (
          <tr key={i}>
            <td>Pier {i + 1}</td>
            <td>{Math.round(wave(seed, i) * 311)}</td>
            <td>{Math.round(wave(seed + 1, i) * 7)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** How often each was drawn, which the tests read. */
const drawn: Record<string, number> = {};
Object.assign(window, { drawn });

function Inside({ it }: { it: Shown }) {
  drawn[it.id] = (drawn[it.id] ?? 0) + 1;
  const seed = it.name.length;
  return (
    <div className="shown">
      <h2>{it.name}</h2>
      {it.kind === 'number' ? (
        <strong>{Math.round(wave(seed, 3) * 1234).toLocaleString('en')}</strong>
      ) : (
        <div>
          {it.kind === 'lines' ? (
            <Lines seed={seed} />
          ) : it.kind === 'bars' ? (
            <Bars seed={seed} />
          ) : (
            <Table seed={seed} />
          )}
        </div>
      )}
    </div>
  );
}

const parts: string[] = [];
Object.assign(window, { parts });
const inside = (it: Shown, part: Element) => void parts.push(`${it.id} ${part.tagName}`);

const draw = (it: Shown) => <Inside it={it} />;

function Page() {
  const edits = useMemo(() => new Edits<Shown>(PAGE), []);
  Object.assign(window, { edits });
  const board = useBoard(edits);
  const [open, setOpen] = useState<'menu' | 'keys'>();
  const commands = [
    ...board.commands,
    {
      id: 'commands',
      title: 'Command menu',
      group: 'View',
      keys: 'Mod-K',
      enabled: true,
      run: () => setOpen('menu'),
    },
    {
      id: 'keys',
      title: 'Keyboard shortcuts',
      group: 'View',
      keys: 'Mod-/',
      enabled: true,
      run: () => setOpen('keys'),
    },
  ];
  useCommandKeys(commands);
  return (
    <CanvasShell skipLabel="Skip to the dashboard">
      <main id="dc-page" tabIndex={-1}>
        <h1 className="dc-sr-only">Harbour shops</h1>
        <Board board={board} label="Harbour shops" onInside={inside}>
          {draw}
        </Board>
      </main>
      <CommandMenu
        commands={commands}
        open={open === 'menu'}
        onOpenChange={() => setOpen(undefined)}
      />
      <ShortcutSheet
        commands={commands}
        more={BOARD_KEYS}
        open={open === 'keys'}
        onOpenChange={() => setOpen(undefined)}
      />
    </CanvasShell>
  );
}

keepTheme();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider>
      <Page />
    </TooltipProvider>
  </StrictMode>,
);
