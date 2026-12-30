// A chart of an answer. The shared chart code draws it; this adds what a widget has under it, and what a click means.
import { useCallback, useMemo, useRef, type MouseEvent, type RefObject } from 'react';
import {
  ChartView,
  SmallCharts,
  useChartLook,
  useSize,
  type ChartViewProps,
  type ChartValue,
  type PageCharts,
  type Pointed,
  type Scale,
} from '@canvas/design/charts';
import { Answered, Says } from './Answered.tsx';
import { Under } from './DataTable.tsx';
import type { Charted } from './chart.ts';
import type { Asked } from './questions.ts';

export interface ChartProps {
  /** What the widget is called, for a screen reader. */
  name: string;
  charts: PageCharts;
  asked: Asked;
  /** What to draw, made from the answer with `chartOf`. Keep it the same while the answer is. */
  charted?: Charted;
  /** The scale that it shares with other charts of the page. */
  scale?: Scale | undefined;
  /** What a click on a category does, in a few words. Null for one that cannot be picked. */
  pickHint?: (category: number) => string | null;
  /** Gives back whether it opened the category, for a chart that can go a level deeper. */
  onPick?: (category: number, add: boolean) => boolean;
  isPicked?: (category: number) => boolean;
  /** Whether a click is about the part under it, such as an axis, and such a click. */
  hasParts?: () => boolean;
  onPart?: (pointed: Pointed) => void;
}

/** A press on a bar gives it the keys, so that Escape and the arrows are about the chart. Beside one, the widget has them. */
const giveKeys = (e: MouseEvent<HTMLDivElement>) => {
  const picture = e.currentTarget.querySelector<HTMLElement>('.dc-chart-picture');
  if (!picture?.contains(e.target as Node) || picture.dataset.pick !== undefined) return;
  const widget = e.currentTarget.closest<HTMLElement>('[data-widget][tabindex]');
  if (!widget) return;
  e.preventDefault();
  widget.focus({ preventScroll: true });
};

export function Chart({ name, charts, asked, charted, scale, onPick, ...picking }: ChartProps) {
  const opened = useRef(false);
  const draw = useCallback(
    (...[look, width, height, more]: Parameters<ChartViewProps['draw']>) => {
      const drawing =
        charted &&
        charts.draw(charted.asked, look, width, height, { ...more, ...(scale && { scale }) });
      if (!drawing) throw new Error('This version cannot show it yet.');
      return drawing;
    },
    [charts, charted, scale],
  );
  return (
    <Answered asked={asked} className="db-chart">
      {(answer) =>
        !answer.rows.length || !charted ? (
          <Says>Nothing here.</Says>
        ) : (
          <div
            className="db-chart-box"
            onMouseDown={(e) => {
              if (e.detail < 2) opened.current = false;
              giveKeys(e);
            }}
            // A second click opens what was picked, and not the widget. Where there is nothing in it to open, the widget is
            // what somebody means.
            onDoubleClick={(e) => {
              if (opened.current) e.stopPropagation();
            }}
          >
            {charted.each ? (
              <Several {...{ name, charts, charted, scale, onPick, opened }} {...picking} />
            ) : (
              <ChartView
                draw={draw}
                label={name}
                onMarks
                under={({ notes }) => <Under says={[...charted.notes, ...notes]} />}
                onPick={onPick && ((category, add) => (opened.current ||= onPick(category, add)))}
                {...picking}
              />
            )}
          </div>
        )
      }
    </Answered>
  );
}

/** One small chart for each value of a field. The page counts the categories of all of them in one go. */
function Several({
  name,
  charts,
  charted: { each = [], notes },
  scale,
  opened,
  onPick,
  pickHint,
  isPicked,
  ...parts
}: Omit<ChartProps, 'asked'> & { charted: Charted; opened: RefObject<boolean> }) {
  const of = (chart: number, category: number) => each[chart]!.from + category;
  return (
    <SmallCharts
      {...{ charts, all: each, scale }}
      label={name}
      onMarks
      firstOf={(chart) => each[chart]!.from}
      under={(own) => <Under says={[...new Set([...notes, ...own])]} />}
      {...(pickHint && { pickHint: (chart, category) => pickHint(of(chart, category)) })}
      {...(isPicked && { isPicked: (chart, category) => isPicked(of(chart, category)) })}
      onPick={
        onPick && ((chart, category, add) => (opened.current ||= onPick(of(chart, category), add)))
      }
      {...parts}
    />
  );
}

/** Which category of a widget's chart something is on, among those of all its small charts. Null beside every mark. */
export function categoryAt(target: Element): number | null {
  const spot = target.closest<HTMLElement>('[data-spot]');
  if (!spot) return null;
  const from = spot.closest<HTMLElement>('[data-first]')?.dataset.first ?? 0;
  return Number(from) + Number(spot.dataset.spot);
}

/** The small line under a big number. It only shows the way that the number went, and the number itself is above it. */
export function Trend({ charts, values }: { charts: PageCharts; values: ChartValue[] }) {
  const box = useRef<HTMLDivElement>(null);
  const size = useSize(box);
  const look = useChartLook();
  const svg = useMemo(
    () => (size && size.height >= 12 ? charts.trend(values, look, size.width, size.height) : null),
    [charts, values, look, size],
  );
  return (
    <div
      ref={box}
      className="db-trend"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: svg ?? '' }}
    />
  );
}
