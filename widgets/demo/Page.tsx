import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { CanvasShell } from '@canvas/design';
import { Board, Edits, useBoard, type Widget } from '@dashboard-canvas/board';
import type {
  MetricFilter,
  MetricQuestion,
  MetricValue,
  PageMetrics,
} from '@canvas/design/metrics';
import {
  BigNumber,
  DataTable,
  DateFilter,
  Filter,
  Filtered,
  choicesQuestion,
  datesOf,
  datesQuestion,
  fieldName,
  keyOf,
  numberQuestion,
  pickText,
  pickedText,
  type Against,
  type DatePick,
  type FilterAs,
  type Order,
  type Settings,
} from '../src';
import { ask } from './asking.ts';
import { DAY } from './data.ts';

interface Shown extends Widget {
  draws: ReactNode;
  /** A filter has its name inside. */
  title?: string;
}

/** What is picked on the page. Every widget asks with it, and so do the filters, each without its own. */
interface Now {
  metrics: PageMetrics;
  picks: Record<string, MetricValue[]>;
  pick: (field: string, values: MetricValue[]) => void;
  dates: DatePick | null;
  setDates: (pick: DatePick | null) => void;
  where: (but?: string) => MetricFilter[];
}
const NowContext = createContext<Now | null>(null);
const useNow = () => useContext(NowContext)!;

const DATES = 'dates';
const datesIn = (metrics: PageMetrics, pick: DatePick | null) => {
  if (!pick) return null;
  const question = datesQuestion(pick, DAY, 'revenue');
  return datesOf(pick, DAY, question ? metrics.ask(question) : undefined);
};

function useAsked(question: MetricQuestion) {
  const { metrics } = useNow();
  const text = JSON.stringify(question);
  return useMemo(() => ask(metrics, JSON.parse(text) as MetricQuestion), [metrics, text]);
}

function ANumber({ metric, against = 'last_year' }: { metric: string; against?: Against }) {
  const { where } = useNow();
  const asked = useAsked(numberQuestion(metric, { against, where: where() }));
  return <BigNumber asked={asked} against={against} />;
}

function AFilter({ field, as }: { field: string; as?: FilterAs }) {
  const { picks, pick, where } = useNow();
  const asked = useAsked(choicesQuestion(field, 'revenue', { where: where(field) }));
  const picked = picks[field] ?? [];
  return (
    <Filter
      name={fieldName(field)}
      asked={asked}
      picked={picked}
      onPick={(values) => pick(field, values)}
      as={as}
    />
  );
}

function ADate() {
  const { metrics, dates, setDates } = useNow();
  const found = useMemo(() => datesIn(metrics, dates), [metrics, dates]);
  return <DateFilter pick={dates} onPick={setDates} day={DAY} dates={found} weekStart={1} />;
}

const FIRST = 20;

function ATable({
  name,
  by,
  metrics,
  settings,
  first = null,
}: {
  name: string;
  by: string;
  metrics: string[];
  settings?: Settings;
  first?: Order | null;
}) {
  const { picks, pick, where } = useNow();
  const [order, setOrder] = useState(first);
  const [limit, setLimit] = useState(FIRST);
  const picked = picks[by] ?? [];
  // What is picked in the table itself fades the others, and leaves them there.
  const question: MetricQuestion = { metrics, by: [by], where: where(by), limit, total: true };
  const asked = useAsked(order ? { ...question, order: [order] } : question);
  return (
    <DataTable
      name={name}
      asked={asked}
      settings={settings}
      order={order}
      onOrder={setOrder}
      onMore={() => setLimit(limit * 10)}
      onPick={({ is: [value] }) => {
        const isOn = picked.length === 1 && keyOf(picked[0]!) === keyOf(value!);
        pick(by, isOn ? [] : [value!]);
      }}
      picked={picked.length ? [{ field: by, is: picked }] : []}
    />
  );
}

const at = (id: string, name: string, place: number[], draws: ReactNode, title?: string): Shown => {
  const [x, y, w, h] = place as [number, number, number, number];
  return { id, name, place: { x, y, w, h }, draws, title };
};

const PAGE: Shown[] = [
  at('dates', 'Dates', [0, 0, 16, 4], <ADate />),
  at('region', 'Region', [16, 0, 18, 4], <AFilter field="Shops[Region]" as="buttons" />),
  at('shop', 'Shop', [34, 0, 14, 4], <AFilter field="Shops[Shop]" />),
  at('revenue', 'Revenue', [0, 4, 12, 8], <ANumber metric="revenue" />, 'Revenue'),
  at(
    'target',
    'Revenue and target',
    [12, 4, 12, 8],
    <ANumber metric="revenue" against={{ metric: 'target', label: 'target' }} />,
    'Revenue and target',
  ),
  at('margin', 'Margin', [24, 4, 12, 8], <ANumber metric="margin" />, 'Margin'),
  at('cost', 'Cost', [36, 4, 12, 8], <ANumber metric="cost" />, 'Cost'),
  at(
    'shops',
    'Shops',
    [0, 12, 30, 30],
    <ATable
      name="Shops"
      by="Shops[Shop]"
      metrics={['revenue', 'gap', 'growth', 'margin', 'average_order']}
      settings={{ 'cells.Revenue': 'bar', 'cells.Margin': 'color' }}
      first={{ by: 'revenue', down: true }}
    />,
    'Shops',
  ),
  at(
    'months',
    'Months',
    [30, 12, 18, 30],
    <ATable
      name="Months"
      by="Calendar[Month]"
      metrics={['revenue', 'gap']}
      settings={{ 'cells.gap': 'bar' }}
    />,
    'Months',
  ),
];

const draw = (it: Shown) => (
  <div className="shown">
    {it.title && <h2>{it.title}</h2>}
    <div>{it.draws}</div>
  </div>
);

export function Page({ metrics }: { metrics: PageMetrics }) {
  const board = useBoard(useMemo(() => new Edits<Shown>(PAGE), []));
  const [picks, setPicks] = useState<Now['picks']>({});
  const [dates, setDates] = useState<DatePick | null>({ before: 'year' });
  const now = useMemo<Now>(() => {
    const found = datesIn(metrics, dates);
    const all: [string, MetricFilter][] = [
      ...(found ? [[DATES, found.where] as [string, MetricFilter]] : []),
      ...Object.entries(picks)
        .filter(([, is]) => is.length)
        .map(([field, is]): [string, MetricFilter] => [field, { field, is }]),
    ];
    return {
      metrics,
      picks,
      pick: (field, values) => setPicks((had) => ({ ...had, [field]: values })),
      dates,
      setDates,
      where: (but) => all.filter(([id]) => id !== but).map(([, filter]) => filter),
    };
  }, [metrics, picks, dates]);
  const on = [
    ...(dates ? [{ id: DATES, name: 'Dates', says: pickText(dates) }] : []),
    ...Object.entries(picks)
      .filter(([, is]) => is.length)
      .map(([field, is]) => ({ id: field, name: fieldName(field), says: pickedText(is) })),
  ];
  return (
    <CanvasShell skipLabel="Skip to the dashboard">
      <main id="dc-page" tabIndex={-1}>
        <h1>Harbour shops</h1>
        <div className="on">
          <Filtered
            filters={on}
            onClear={(id) => (id === DATES ? setDates(null) : now.pick(id, []))}
            onClearAll={() => {
              setDates(null);
              setPicks({});
            }}
          />
        </div>
        <NowContext value={now}>
          <div className="page">
            <Board board={board} label="Harbour shops">
              {draw}
            </Board>
          </div>
        </NowContext>
      </main>
    </CanvasShell>
  );
}
