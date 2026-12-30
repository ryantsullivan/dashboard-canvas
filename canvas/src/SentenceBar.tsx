// The sentence of a widget on its toolbar. Each part of it opens a menu that changes this part and leaves the rest.
import { useContext, useSyncExternalStore, type ReactNode, type SyntheticEvent } from 'react';
import {
  CommandDropdown,
  ToolbarSeparator,
  offer,
  type Command,
  type MenuEntry,
} from '@canvas/design';
import {
  ChartArea,
  ChartBar,
  ChartBarDecreasing,
  ChartBarStacked,
  ChartColumn,
  ChartColumnStacked,
  ChartLine,
  ChartNoAxesCombined,
  ChartNoAxesGantt,
  ChartPie,
  ChartScatter,
  Donut,
  Funnel,
  Grid3x3,
  Plus,
  Sigma,
  Table,
} from '@canvas/design/icons';
import {
  SentenceError,
  type SentenceChange,
  type SentenceGroup,
  type SentenceMetric,
  type SentenceNames,
  type SentencePart,
  type SentenceTake,
  type SentenceView,
  type Sentences,
} from '@dashboard-canvas/dash-page';
import { CHARTS, CROSSED } from '@dashboard-canvas/widgets';
import type { MetricColumn } from '@canvas/design/metrics';
import { NumbersContext, useDrawn } from './Content';
import { alike, isScenario } from './inputs';

/** What this version can draw, by the ids of the shared chart code. */
const DRAWN = ['number', 'table', ...CROSSED, ...CHARTS];
/** By the words of a chart, or by its id where several have the same picture. */
const PICTURES: Record<string, typeof Plus> = {
  number: Sigma,
  table: Table,
  'cross-tab': Grid3x3,
  'heat-table': Grid3x3,
  columns: ChartColumn,
  bars: ChartBar,
  stacked: ChartColumnStacked,
  'stacked bars': ChartBarStacked,
  'stacked-share': ChartColumnStacked,
  'bars to 100%': ChartBarStacked,
  line: ChartLine,
  slope: ChartLine,
  area: ChartArea,
  'stacked-area': ChartArea,
  'area-share': ChartArea,
  combo: ChartNoAxesCombined,
  pie: ChartPie,
  doughnut: Donut,
  waterfall: ChartNoAxesGantt,
  funnel: Funnel,
  scatter: ChartScatter,
  bubbles: ChartScatter,
  target: ChartBarDecreasing,
  dots: ChartScatter,
  'back-to-back': ChartBar,
  pareto: ChartNoAxesCombined,
  'range-bars': ChartNoAxesGantt,
  steps: ChartLine,
  histogram: ChartColumn,
  'stacks-in-groups': ChartColumnStacked,
};
/** For one of a few. The others have no use there. */
const FEW_LOOKS = ['menu', 'buttons', 'list'];
const INPUT_LOOKS = ['slider', 'number box'];
/** How a number that is worked out for each customer is taken together. */
const TAKES: Record<SentenceTake, string> = {
  average: 'Average per',
  median: 'Median per',
  largest: 'Largest per',
  smallest: 'Smallest per',
};
const LOOKS = ['menu', 'buttons', 'list', 'slider', 'date range', 'search box'];

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
/** What happens in a menu is not for the toolbar that it hangs on. */
const keep = (e: SyntheticEvent) => {
  if (!e.currentTarget.contains(e.target as Node)) e.stopPropagation();
};

const readOr = (sentences: Sentences, text: string): SentenceView | null => {
  try {
    return sentences.read(text);
  } catch (error) {
    if (error instanceof SentenceError) return null;
    throw error;
  }
};

export function SentenceBar({
  id,
  text,
  onChange,
  onSay,
}: {
  id: string;
  text: string;
  onChange: (text: string) => void;
  onSay: (words: string) => void;
}) {
  const numbers = useContext(NumbersContext)!;
  useSyncExternalStore(numbers.subscribe, numbers.getStanding);
  const { sentences } = numbers;
  const drawn = useDrawn(id);
  const view = sentences && readOr(sentences, text);
  if (!sentences || !view) return null;
  const change = (wanted: SentenceChange) => {
    try {
      const next = sentences.change(text, wanted);
      onChange(next.text);
      if (next.also?.length) onSay(next.also.join(' '));
    } catch (error) {
      if (!(error instanceof SentenceError)) throw error;
      onSay(error.problem.message);
    }
  };
  const columns = ('asked' in drawn && drawn.asked.answer?.columns) || [];
  const about = { view, names: numbers.getNames(), sentences, change, say: onSay, columns };
  const more = moreOf(about);
  return (
    <span className="db-sentence" onKeyDown={keep} onPointerDown={keep}>
      {view.pieces.map(({ text, part }, i) => {
        const groups = part === undefined ? [] : menuOf(part, about);
        if (!groups.flat().length) return <span key={i}>{text}</span>;
        return (
          <Opens key={i} groups={groups} label={`Change ${text}`}>
            {text}
          </Opens>
        );
      })}
      {more.flat().length > 0 && (
        <>
          <ToolbarSeparator />
          <Opens groups={more} label="Add to it" tip="Add to it">
            <Plus size={16} aria-hidden="true" />
          </Opens>
        </>
      )}
    </span>
  );
}

function Opens({
  groups,
  label,
  tip,
  children,
}: {
  groups: MenuEntry[][];
  label: string;
  tip?: string;
  children: ReactNode;
}) {
  return (
    <CommandDropdown
      align="start"
      label={label}
      tip={tip}
      groups={groups}
      trigger={
        <button
          type="button"
          className="dc-bubble-button dc-bubble-button-wide db-part"
          aria-label={label}
        >
          {children}
        </button>
      }
    />
  );
}

interface About {
  view: SentenceView;
  names: SentenceNames;
  sentences: Sentences;
  change: (wanted: SentenceChange) => void;
  say: (words: string) => void;
  /** Of the answer that the widget shows now. */
  columns: MetricColumn[];
}

const one = (id: string, title: string, run: () => void, checked?: boolean): Command => ({
  ...offer(id, title, run),
  ...(checked !== undefined && { checked }),
});

/** The fields, those of the calendar first. */
const fieldsOf = (
  { fields }: SentenceNames,
  now: string | undefined,
  pick: (field: string) => void,
): Command[][] => {
  const isTime = ({ field }: { field: string }) => field.startsWith('Calendar[');
  return [fields.filter(isTime), fields.filter((field) => !isTime(field))].map((all) =>
    all.map(({ field, label }) => one(`field ${field}`, label, () => pick(field), field === now)),
  );
};

const isNumber = ({ fields }: SentenceNames, name: string) => {
  const field = fields.find((one) => alike(one.field, name));
  return (field?.kind === 'number' || field?.kind === 'decimal') && !name.startsWith('Calendar[');
};
/** A field as it first comes in. A number is in ranges, or each different amount would have a bar of its own. */
const fresh = (names: SentenceNames, field: string): SentenceGroup =>
  isNumber(names, field) ? { field, ranges: 'auto' } : { field };

/** The widths that people count in: 1, 2 and 5 times a power of ten. Two narrower than now, and two wider. */
function widthsAround(width: number): number[] {
  const steps = [-1, 0, 1, 2].flatMap((n) => {
    const power = Math.floor(Math.log10(width) + 1e-9) + n - 1;
    return [1, 2, 5].map((one) => Number(`${one}e${power}`));
  });
  const at = steps.findIndex((one) => one >= width);
  const near = [...steps.slice(Math.max(0, at - 2), at), width];
  near.push(...steps.filter((one) => one > width).slice(0, 2));
  return near.filter((one) => one === width || width < 1 || one >= 1);
}

/** How a number is put in ranges: by itself, or as wide as somebody wants. */
function rangesOf(
  group: SentenceGroup,
  at: number,
  { names, columns, change }: About,
  isHistogram: boolean,
): MenuEntry[] {
  const { ranges } = group;
  if (!isNumber(names, group.field)) return [];
  const column = columns[at];
  const now = column && 'field' in column ? column.field.ranges : undefined;
  const set = (ranges: SentenceGroup['ranges']) => () =>
    change({ set_group: [at, { ...group, ranges }] });
  const isOwn = ranges === 'auto' || (isHistogram && ranges === undefined);
  // Where the ranges end stays, so that one very large number does not make a hundred empty bars.
  const wide = (width: number) => {
    const edge = (n: number) => Number((n * width).toFixed(9));
    const from = now?.from !== undefined && edge(Math.floor(now.from / width));
    const to = now?.to !== undefined && edge(Math.ceil(now.to / width));
    const isOpen = from !== false || to !== false;
    const ends = { ...(from !== false && { from }), ...(to !== false && { to }) };
    const title = width.toLocaleString('en-US', { maximumFractionDigits: 9 });
    return one(
      `width ${width}`,
      title,
      set(isOpen ? { width, ...ends } : width),
      !isOwn && width === now?.width,
    );
  };
  const auto = one('auto', 'Automatic', set(isHistogram ? undefined : 'auto'), isOwn);
  const none = one('none', 'Each number', set(undefined), ranges === undefined);
  return [
    {
      id: 'ranges',
      title: 'Ranges',
      within: [
        isHistogram ? [auto] : [none, auto],
        now?.width ? widthsAround(now.width).map(wide) : [],
      ],
    },
  ];
}

function menuOf(part: SentencePart, about: About): MenuEntry[][] {
  const { view, names, sentences, change, say } = about;
  const { sentence } = view;
  if ('set' in sentence) {
    if (part === 'chart') {
      const now = sentence.set.as ?? 'slider';
      return [
        INPUT_LOOKS.map((look) =>
          one(look, capital(look), () => change({ set_chart: look }), look === now),
        ),
      ];
    }
    const inputs = names.metrics.filter(({ input }) => input);
    return [
      inputs.map(({ name, label }) =>
        one(
          `input ${name}`,
          label,
          () => change({ set_metric: [0, { metric: name }] }),
          alike(name, sentence.set.input),
        ),
      ),
    ];
  }
  const isFilter = 'filter' in sentence;
  if (part === 'chart') {
    if (isFilter)
      return [
        (isScenario(sentence.filter.by.field) ? FEW_LOOKS : LOOKS).map((look) =>
          one(look, capital(look), () => change({ set_chart: look }), sentence.filter.as === look),
        ),
      ];
    const pictures = sentences.pictures(view.text).filter(({ id }) => DRAWN.includes(id));
    const entry = ({ name, words, id, chosen, why_not }: (typeof pictures)[number]): Command => {
      const Picture = PICTURES[name] ?? PICTURES[id] ?? ChartColumn;
      // What does not fit says what it needs.
      const run = () => (why_not ? say(why_not) : change({ set_chart: name }));
      return {
        ...one(name, capital(words.replace(/^an? /, '')), run, chosen || undefined),
        icon: <Picture size={16} />,
      };
    };
    const isTable = ({ id }: { id: string }) => ['number', 'table', ...CROSSED].includes(id);
    const fits = pictures.filter(({ why_not, chosen }) => chosen || !why_not);
    const others = pictures.filter((one) => !fits.includes(one));
    return [
      fits.filter(isTable).map(entry),
      fits.filter((one) => !isTable(one)).map(entry),
      others.length ? [{ id: 'others', title: 'Others', within: [others.map(entry)] }] : [],
    ];
  }
  if (part === 'total') return [[one('remove', 'Remove', () => change({ set_total: false }))]];
  if (part === 'each') {
    const now = 'show' in sentence ? sentence.show.each?.field : undefined;
    return [
      ...fieldsOf(names, now, (field) => change({ set_each: fresh(names, field) })),
      [one('remove', 'Remove', () => change({ set_each: null }))],
    ];
  }
  if ('filter' in part)
    return [[one('remove', 'Remove', () => change({ remove_filter: part.filter }))]];
  if ('group' in part) {
    const at = part.group;
    const now = isFilter ? sentence.filter.by : sentence.show.by[at];
    if (!now) return [];
    // What was said of the old field, such as its top five, is not about the new one.
    const isHistogram = sentences.pictures(view.text).some((o) => o.chosen && o.id === 'histogram');
    // A filter has a slider for numbers, and a histogram its own ranges.
    const isPlain = isFilter || (isHistogram && at === 0);
    const all = fieldsOf(names, now.field, (field) =>
      change({ set_group: [at, isPlain ? { field } : fresh(names, field)] }),
    );
    const drop = one('remove', 'Remove', () => change({ remove_group: at }));
    if (isFilter) return all;
    return [rangesOf(now, at, about, isHistogram && at === 0), ...all, [drop]];
  }
  if (isFilter) return [];
  const at = part.metric;
  const now = sentence.show.metrics[at];
  if (!now) return [];
  const isLargest = now.order === 'largest_first';
  const per = (per: SentenceMetric['per']) => () => change({ set_metric: [at, { ...now, per }] });
  const { take = 'average', field } = now.per ?? {};
  return [
    names.metrics.map(({ name, label }) =>
      one(
        `metric ${name}`,
        label,
        () => change({ set_metric: [at, { ...now, metric: name, is: undefined }] }),
        !now.is && name === now.metric,
      ),
    ),
    [
      {
        id: 'per',
        title: field ? TAKES[take] : 'Average per',
        within: [
          field ? [one('no per', 'Together', per(undefined))] : [],
          ...fieldsOf(names, field, (field) => per({ take, field })()),
          field
            ? Object.entries(TAKES).map(([own, title]) =>
                one(own, title, per({ take: own as SentenceTake, field }), own === take),
              )
            : [],
        ],
      },
    ],
    sentence.show.by.length
      ? [
          one(
            'largest',
            'Largest first',
            () => change({ set_order: isLargest ? null : { metric: [at, 'largest_first'] } }),
            isLargest,
          ),
        ]
      : [],
    sentence.show.metrics.length > 1
      ? [one('remove', 'Remove', () => change({ remove_metric: at }))]
      : [],
  ];
}

/** What can come into a sentence that shows numbers. */
function moreOf({ view, names, change, sentences }: About): MenuEntry[][] {
  const { sentence } = view;
  if (!('show' in sentence)) return [];
  const { metrics, by, each, total } = sentence.show;
  const id = sentences.pictures(view.text).find(({ chosen }) => chosen)?.id ?? 'table';
  const has = new Set(metrics.map(({ metric }) => metric));
  const more = names.metrics.filter(({ name }) => !has.has(name));
  return [
    [
      {
        id: 'metric',
        title: 'Number',
        within: [
          more.map(({ name, label }) =>
            one(`metric ${name}`, label, () => change({ add_metric: { metric: name } })),
          ),
        ],
      },
      {
        id: 'field',
        title: 'By',
        within: fieldsOf(names, undefined, (field) =>
          change({ add_group: fresh(names, field) }),
        ).map((all) => all.map(({ checked: _, ...entry }) => entry)),
      },
      ...(by.length && !each && !['number', 'table', ...CROSSED].includes(id)
        ? [
            {
              id: 'each',
              title: 'One for each',
              within: fieldsOf(names, undefined, (field) =>
                change({ set_each: fresh(names, field) }),
              ).map((all) => all.map(({ checked: _, ...entry }) => entry)),
            },
          ]
        : []),
    ],
    by.length && !total ? [one('total', 'Total', () => change({ set_total: true }))] : [],
  ];
}
