// What the widgets of the open page show: each sentence becomes a question for the metrics engine, which runs in the
// page, and what somebody picks goes into the questions of all the others. What is picked belongs to whoever looks,
// and is never saved.
import {
  MetricsError,
  type MetricColumn,
  type MetricDay,
  type MetricField,
  type MetricFilter,
  type MetricProblem,
  type MetricQuestion,
  type MetricRows,
  type MetricTable,
  type MetricUnit,
  type MetricValue,
  type PageMetrics,
  type MetricLink,
} from '@canvas/design/metrics';
import {
  createCharts,
  sharedScales,
  type ChartAsked,
  type ChartValue,
  type PageCharts,
  type Scale,
} from '@canvas/design/charts';
import type { ModelView } from '@canvas/design/model';
import {
  CLICKS,
  NOTHING,
  back,
  behind,
  chipsOf,
  chosenBy,
  chosenMarks,
  chosenValues,
  clear,
  clickOn,
  close,
  fieldKey,
  finer,
  isWrittenAlike,
  leavesOut,
  levelKey,
  levelOf,
  opens,
  pageOf,
  partKey,
  remembering,
  remove,
  sameAs,
  showOne,
  textOf,
  tiesOf,
  trailOf,
  type Asker,
  type Chosen,
  type Clicks,
  type Level,
  type Mark,
  type Page,
  type Part,
  type Shown as Answered,
  type Ties,
} from '@dashboard-canvas/clicks';
import { About, metricLabel, textsIn, type Expr, type TableShape } from '@dashboard-canvas/metrics';
import {
  SentenceError,
  startPage,
  type PageModule,
  type SaidInWords,
  type SentenceDrawing,
  type SentenceGroup,
  type SentenceHow,
  type SentenceNames,
  type SentenceSet,
  type SentenceView,
} from '@dashboard-canvas/dash-page';
import {
  CHARTS,
  CROSSED,
  ERRORS,
  PRESETS,
  chartOf,
  choicesQuestion,
  columnName,
  containsFilter,
  crossed,
  dayText,
  datesOf,
  datesQuestion,
  endsQuestion,
  fieldName,
  inputText,
  isError,
  keyOf,
  nameText,
  numberQuestion,
  numberText,
  pickText,
  pickedText,
  rulesOf,
  settingsOf,
  shortText,
  spanFilter,
  type Against,
  type Aim,
  type Asked,
  type ChartColumn,
  type Charted,
  type ColumnLook,
  type DatePick,
  type Dates,
  type FilterAs,
  type Grid,
  type Input,
  type InputAs,
  type Moved,
  type Narrowed,
  type Order,
  type RowLook,
  type Settings,
  type Span,
} from '@dashboard-canvas/widgets';
import type { NumberColumn } from './Colors';
import {
  BASE,
  SCENARIO,
  YOURS,
  alike,
  comparesScenarios,
  isScenario,
  isSettled,
  whatIfOf,
  type Scenario,
  type WhatIf,
} from './inputs';
import type { Page as PageOfFile } from './dashboard';
import type { Shown } from './widgets';

/** A table, where a column can say what a person has to settle about it. */
type DataTable = Omit<MetricTable, 'columns'> & {
  columns: (MetricTable['columns'][number] & { doubt?: string })[];
  /** The rows are not in `values` but come after this, in so many bytes. A column with a doubt has some of its texts there. */
  bytes?: number;
};

/** The rows of the tables that have `bytes`, one after the other. */
export interface Rows {
  /** The next so many bytes. */
  next: (length: number) => AsyncIterable<Uint8Array>;
  /** Nobody wants the rest. */
  stop: () => void;
}

/** What `GET /api/dashboard/data` answers. */
export interface Data {
  model: ModelView;
  tables: DataTable[];
  /** Tables of the model that cannot be read now, each with a sentence that says why. The others are in `tables`. */
  missing?: Missing[];
  /** What `follows` hears of this data. */
  stamp?: string | null;
}

export interface Missing {
  name: string;
  says: string;
}

/** The numbers of a file that somebody saved: what the canvas worked out then, and the totals to ask. */
export interface FromFile {
  saved: Saved;
  /** What draws its charts. */
  charts: WebAssembly.Module;
  /** What answers in place of the metrics engine. Each page has totals of its own. */
  metrics: (page: string) => Pick<PageMetrics, 'ask' | 'describe' | 'behind' | 'seek'>;
}

/** What the page works out from the model and its sentences, ready-made, so that a file needs neither. It is JSON. */
export interface Saved {
  /** By the widget. */
  plans: Record<string, Plan>;
  ties: Ties;
  weekStart: number;
  /** The sign of the currency, where the model names one. */
  money?: string;
  /** For the field of each date range, the last day of the data, and which days its periods have. */
  days: Record<string, { last: MetricDay; periods: Record<string, Dates> }>;
  /** The fields that a metric is made of, by its name. */
  used: Record<string, string[]>;
  /** What readers can move, and the scenarios. */
  whatIf?: WhatIf;
  /** What a page about one thing asks for the things that there are, by the page. */
  things: Record<string, MetricQuestion>;
  /** The names in a field in the order of their colors, so that the file has those of the canvas. */
  colors?: Record<string, string[]>;
  /** The tables that were missing when it was saved. */
  missing?: Missing[];
}

/** What somebody can ask on a page, as `crates/dash-totals` wants it. */
export interface AsksOf {
  id: string;
  /** `still` ones have nothing in them that can be picked. */
  askers: (Asker & { still: boolean })[];
  /** `free` ones hold a stretch or some letters, and `start` is what they hold when the page opens. */
  filters: { field: MetricField; each?: MetricUnit; free: boolean; start?: MetricFilter }[];
}

/** The model that the page works with, and what its menus know of it. */
export interface Model {
  view: ModelView;
  about: About;
}

type Ends = Record<string, MetricDay>;

/** What a filter holds. */
type Held =
  | { is: 'values'; values: MetricValue[] }
  | { is: 'dates'; pick: DatePick | null }
  | { is: 'span'; span: Span | null }
  | { is: 'letters'; typed: string };

interface Follows {
  /** What is picked elsewhere and changes nothing here, by name. */
  loose: string[];
}

/** Something that a widget follows or leaves out. `field` is what its file says to leave it out. */
export interface Followed {
  field: string;
  name: string;
  on: boolean;
}

/** What a widget shows, ready to be drawn. */
export type Drawn =
  /** `yet` is a kind that this version has no picture for. */
  /** `about` says only what it is about: what is wrong with the data stands once, at the top of the page. */
  /** `waits` is for a table that is missing, and nothing is wrong with its sentence. */
  | {
      is: 'nothing';
      says?: string;
      yet?: boolean;
      about?: boolean;
      waits?: boolean;
      title?: string;
    }
  | ({
      is: 'number';
      title: string;
      asked: Asked;
      against?: Against;
      moved?: Moved;
      look?: ColumnLook;
      settings: Settings;
      /** The number over time, for the small line under it. */
      trend?: ChartValue[];
    } & Follows)
  | ({
      is: 'table';
      title: string;
      asked: Asked;
      looks: ColumnLook[];
      settings: Settings;
      ends?: Ends;
      order: Order | null;
      rowLooks: RowLook[];
      path: Answered['path'];
    } & Follows)
  | ({
      is: 'chart';
      title: string;
      asked: Asked;
      charted?: Charted;
      /** The scale that it shares with other charts of the page. */
      scale?: Scale;
      /** The categories that are picked here. */
      picked: ReadonlySet<number>;
      path: Answered['path'];
    } & Follows)
  /** A table with a column for each value of a second field. */
  | ({
      is: 'cross';
      title: string;
      asked: Asked;
      looks: ColumnLook[];
      settings: Settings;
      /** Its cells are colored by their size. */
      isHeat: boolean;
      rowLooks: RowLook[];
      path: Answered['path'];
    } & Follows)
  | ({ is: 'filter'; name: string; field: MetricField; asked: Asked } & FilterDrawn & Follows)
  /** A number that readers move. `from` is the scenario that it is in now. */
  | {
      is: 'input';
      input: Input;
      as: InputAs;
      value: number;
      from?: string;
      /** The numbers of the page that go by it, to reach a target with. */
      aims: Aim[];
    }
  /** The numbers within some words, by what stands in the braces. */
  | ({ is: 'words'; numbers: Map<string, WordNumber> } & Follows);

type FilterDrawn =
  /** With `one`, one of them is always picked. */
  | { as: FilterAs; picked: MetricValue[]; one?: boolean }
  | { as: 'slider'; span: Span | null }
  | { as: 'search box'; typed: string }
  | {
      as: 'date range';
      pick: DatePick | null;
      day: MetricDay;
      dates: Dates | null;
      weekStart: number;
      presets: readonly DatePick[];
    };

/** `isPlain` ones are words like those around them. */
export type WordNumber =
  /** `isAlone` is a name without another one to compare it with. */
  | { text: string; full?: string; isPlain?: boolean; isAlone?: boolean }
  /** `isBlank` is not wrong: there are no rows for it. */
  | { problem: string; isBlank?: boolean };

/** A widget as its sentence has it, before anything is asked. It is JSON, as a saved file has it. */
type Plan =
  /** `waits` are the missing tables that it cannot be shown without. */
  | { is: 'nothing'; drawn: Drawn; waits?: string[] }
  | {
      is: 'data';
      kind: 'number' | 'table' | 'chart' | 'cross';
      asker: Asker;
      drawing: SentenceDrawing;
      /** The settings that the person changed, without those of the sentence. */
      own?: Settings;
      /** What the small line under a number asks, and the totals of a cross-tab. */
      beside?: MetricQuestion;
      against?: Against;
      moved?: Moved;
      settings: Settings;
      /** For color rules: the last day with data, by the metrics that add up over the days. */
      ends?: Ends;
    }
  | {
      is: 'filter';
      by: SentenceGroup;
      as: NonNullable<FilterDrawn['as']>;
      name: string;
      /** The conditions on what it offers. */
      where: MetricFilter[];
      start?: Held;
      /** What it asks for its choices or its ends. The page works it out from its widgets, and a file has it. */
      question?: MetricQuestion;
    }
  | { is: 'input'; input: Input; as: InputAs }
  | {
      is: 'words';
      within: Within[];
      leaves?: string[];
      /** The widget under whose title they stand. */
      of?: string;
    };

/** One pair of braces: what it asks, or why it cannot be read. */
interface Within {
  inner: string;
  said: SaidInWords;
  problem?: string;
  waits?: string[];
}

/** What a reader did on one page. */
interface Reading {
  /** By the field of the filter. */
  held: Map<string, Held>;
  clicks: Clicks;
  tables: Map<string, { order?: Order | null; limit?: number }>;
  /** Which one a page about one thing shows. Without it, the first. */
  thing?: { value: MetricValue };
  /** What was picked on the page from which this one was opened. */
  along: Along[];
}

/** Something that narrows a page although it was picked on another one. */
type Along = { key: string; name: string } & (
  { by: SentenceGroup; as: FilterDrawn['as']; held: Held } | { marks: Mark[] }
);

/** A page about one thing that can be opened from here. */
export interface Opens {
  page: string;
  title: string;
  thing: MetricValue;
  /** What people read for it: Harbour. */
  name: string;
}

/** Where somebody was when they opened the page about one thing. */
export interface CameFrom {
  page: string;
  /** What they opened it from. */
  widget?: string;
  /** That widget was as large as the page. */
  large?: boolean;
}

/** What the top of a page about one thing says. */
export interface Subject {
  /** The name of the field: Shop. */
  name: string;
  thing: MetricValue;
}

export type Standing = { is: 'loading' } | { is: 'none'; says: string } | { is: 'ready' };

const WAITING: Drawn = { is: 'nothing' };
export const NO_DATA = 'There is no data yet.';
const FAILED = 'The numbers could not be loaded.';
/** How long the page may be busy before the browser gets a turn, in milliseconds. */
const TURN = 12;
/** From here on, a widget with an old number says so. */
const SLOW = 150;
const FIRST = 100;
/** More points than this in a chart could not be told apart. */
const POINTS = 5000;
/** The colors of a chart. */
const COLORS = 6;
/** The rows that are shown behind a number. */
const BEHIND = 200;
/** What a click on a value does that has something in it. */
const OPEN = 'Open it';
/** So many names fit in a menu. */
const FEW = 50;
/** A day that no table has: a period without data is no reason to show everything. */
const NEVER = '0001-01-01';
/** What in a formula leaves out rows. */
const NARROWS = ['where', 'at', 'over', 'up_to', 'reaching', 'open_until'];
/** Names that no model has. */
const LAST = 'shown_last';

const problemOf = (error: unknown): MetricProblem | undefined =>
  error instanceof MetricsError && !error.fatal ? error.problem : undefined;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
/** What stands in braces within some words. */
export const inWords = (words: string): string[] => [
  ...new Set([...words.matchAll(/\{([^{}]+)\}/g)].map(([, inner]) => inner!)),
];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const isCalendar = (field: MetricField) => fieldKey(field).startsWith('calendar[');
/** The name under which the thing of a page is held, and what a file calls the question for all of them. */
const ABOUT = 'about';
const NOTHING_HELD = (as: FilterDrawn['as']): Held =>
  as === 'date range'
    ? { is: 'dates', pick: null }
    : as === 'slider'
      ? { is: 'span', span: null }
      : as === 'search box'
        ? { is: 'letters', typed: '' }
        : { is: 'values', values: [] };
const heldText = (held: Held): string =>
  held.is === 'values'
    ? pickedText(held.values)
    : held.is === 'dates'
      ? pickText(held.pick)
      : held.is === 'span'
        ? held.span
          ? `${numberText(held.span.from)} to ${numberText(held.span.to)}`
          : ''
        : held.typed.trim();
const isEmpty = (held: Held): boolean =>
  held.is === 'values'
    ? !held.values.length
    : held.is === 'dates'
      ? !held.pick
      : held.is === 'span'
        ? !held.span
        : !held.typed.trim();

/** What the line under a title goes by, beside its widget. */
export const lineOf = (id: string): string => `${id} line`;
const lines = new WeakMap<Shown['fields'], Shown>();
/** The lines under titles are words of their own, which follow what their widget follows. */
const withLines = (widgets: Shown[]): Shown[] =>
  widgets.flatMap((widget) => {
    const { type, words, ignores } = widget.fields;
    if (type !== 'data' || !inWords(text(words)).length) return widget;
    // The same fields each time, so that only a line that changed is read again.
    const line = lines.get(widget.fields) ?? {
      ...widget,
      id: lineOf(widget.id),
      fields: { type: 'words', words, ignores, of: widget.id },
    };
    lines.set(widget.fields, line);
    return [widget, line];
  });

/** The fields that a widget does not follow, from its file. */
function leavesOf({ ignores }: Shown['fields']): { leaves?: string[] } {
  const all = Array.isArray(ignores) ? ignores.filter((one) => typeof one === 'string') : [];
  return all.length ? { leaves: all } : {};
}

/** What stands after the change of a number: 4.2% on last year. */
function thanOf(how: SentenceHow | undefined, label: string): string {
  const from =
    how &&
    typeof how === 'object' &&
    ('growth' in how ? how.growth : 'change' in how && how.change);
  if (!from) return label.charAt(0).toLowerCase() + label.slice(1);
  if (from === 'previous') return 'on the period before';
  const { n, unit } = from.ago;
  return n === 1 ? `on last ${unit}` : `on ${n} ${unit}s ago`;
}

/** The value that a filter starts with, from its file. What does not fit its kind is no start. */
function startOf(as: string, start: unknown): Held | undefined {
  if (start === undefined || start === null) return undefined;
  const all = start as Record<string, unknown>;
  if (as === 'date range') {
    const isPick =
      typeof start === 'object' &&
      (typeof all.last === 'number' ||
        [all.this, all.before].some((one) =>
          ['week', 'month', 'quarter', 'year'].includes(text(one)),
        ) ||
        [all.from, all.to].every((one) => /^\d{4}-\d\d-\d\d$/.test(text(one))));
    return isPick ? { is: 'dates', pick: start as DatePick } : undefined;
  }
  if (as === 'slider')
    return typeof all.from === 'number' && typeof all.to === 'number'
      ? { is: 'span', span: { from: all.from, to: all.to } }
      : undefined;
  if (as === 'search box')
    return typeof start === 'string' ? { is: 'letters', typed: start } : undefined;
  return Array.isArray(start) ? { is: 'values', values: start as MetricValue[] } : undefined;
}

export class Numbers {
  private standing: Standing = { is: 'loading' };
  private engine: PageModule | undefined;
  private charts: PageCharts | undefined;
  /** In a saved file, what it has in place of the engine. */
  private file: FromFile | undefined;
  private readonly ofPages = new Map<string, Asks>();
  private metrics!: Asks;
  private ties: Ties = {};
  private names: SentenceNames = { metrics: [], fields: [] };
  /** The date that the data goes by, and the last day of it. */
  private last: { field: MetricField; day: MetricDay } | undefined;
  private weekStart = 0;
  private whatIf: WhatIf = { inputs: [], scenarios: [] };
  /** Where the reader moved inputs to, by their names. It holds for all pages, since they are of one model. */
  private readonly moved = new Map<string, number>();
  /** The inputs that a metric goes by. */
  private readonly goesBy = new Map<string, string[]>();
  private lastAsked: MetricQuestion | undefined;
  private restarted = false;
  /** By the sentence. */
  private titles = new Map<string, string>();

  private readonly readings = new Map<string, Reading>();
  private page = '';
  private widgets: Shown[] = [];
  /** The field that the page is about. */
  private about: MetricField | undefined;
  /** The pages from which others were opened, the last one at the end, each as it was left. */
  private trail: { from: CameFrom; reading: Reading }[] = [];
  private subject: Subject | null = null;
  private plans = new Map<string, { fields: Shown['fields']; plan: Plan }>();
  private asked: Page | undefined;

  private readonly drawn = new Map<string, Drawn>();
  private readonly answers = new Map<string, Answered>();
  /** For what is drawn by categories and series: which row of the answer has which, and the column of the categories. */
  private readonly grids = new Map<string, Pick<Charted, 'grid' | 'about'>>();
  /** The names of each field that have had a color, in the order of those. */
  private colors = new Map<string, string[]>();
  private readonly listeners = new Set<() => void>();
  private readonly ofWidget = new Map<string, Set<() => void>>();
  /** The widgets whose numbers are not those of now, in the order in which they are asked. */
  private stale: string[] = [];
  private working = false;
  private slow: ReturnType<typeof setTimeout> | undefined;
  private bar: Narrowed[] = [];

  /** `open` gives the module and the data, what a saved file has of them, or null where the dashboard has none. */
  constructor(
    private readonly open: () => Promise<
      | { module: WebAssembly.Module; charts: WebAssembly.Module; data: Data; rows?: Rows }
      | FromFile
      | null
    >,
  ) {
    void this.start();
  }

  /** What the engine last said of the data. */
  private stamp: string | null | undefined;
  private starts = 0;
  /** The word that the data was loaded once more for. */
  private reloads: string | null | undefined;
  private loading = true;
  private model: Model | null = null;
  private shapes: TableShape[] = [];
  private missing: Missing[] = [];

  /** Loads the data again once the model or a file that it reads has changed. What was picked stays. */
  follows = (stamp: string | null): void => {
    const had = this.stamp;
    this.stamp = stamp;
    if (had === stamp) return;
    // The first word of it is about the data that is being loaded, unless there was none.
    if (had !== undefined || (stamp && this.standing.is === 'none')) void this.start();
  };

  private async start(): Promise<void> {
    const start = ++this.starts;
    this.loading = true;
    let rows: Rows | undefined;
    try {
      const found = await this.open();
      if (found && 'rows' in found) rows = found.rows;
      // Another change came meanwhile, and its data is on the way.
      if (start !== this.starts) return;
      const data = found && 'data' in found ? found.data : undefined;
      // A file that changed before the page heard of it for the first time is another one than was loaded.
      if (data?.stamp !== undefined) {
        if (this.stamp === undefined) this.stamp = data.stamp;
        else if (this.stamp !== data.stamp && this.stamp !== this.reloads) {
          this.reloads = this.stamp;
          return void this.start();
        }
      }
      if (!found) this.isGone(NO_DATA);
      else {
        this.charts ??= await createCharts(found.charts);
        if ('saved' in found) this.useFile(found);
        else await this.load(start, found.module, found.data, found.rows);
      }
      if (start !== this.starts) return;
    } catch (error) {
      if (start !== this.starts) return;
      this.isGone(error instanceof Error ? error.message : FAILED);
    } finally {
      rows?.stop();
    }
    this.loading = false;
    this.plans.clear();
    this.plan();
    this.changed();
  }

  private isGone(says: string): void {
    this.engine = undefined;
    this.model = null;
    // The engine marks names of files as code.
    this.standing = { is: 'none', says: says.replaceAll('`', '') };
  }

  private async load(
    start: number,
    module: WebAssembly.Module,
    { model, tables, missing = [] }: Data,
    rows?: Rows,
  ): Promise<void> {
    const problem = model.stopped ?? (model.metrics === undefined ? model.problems[0] : undefined);
    if (problem) throw new Error(problem.message);
    if (model.metrics === undefined) throw new Error(NO_DATA);
    const engine = await startPage(module);
    // One that ends late must not put old data in the place of newer.
    if (start !== this.starts) return;
    let fits = engine.metrics.model(model.metrics);
    for (const table of tables) {
      if (table.bytes === undefined) fits = engine.metrics.table(table);
      else fits = await engine.take(table.bytes, rows!.next(table.bytes));
      if (start !== this.starts) return;
    }
    this.shapes = tables.map(({ name, columns }) => ({
      name,
      columns: columns.map(({ name, kind, doubt, values }) => ({
        name,
        kind,
        ...(doubt && { doubt: { says: doubt, texts: textsIn(values) } }),
      })),
    }));
    // The engine marks names of files as code.
    this.missing = missing.map(({ name, says }) => ({ name, says: says.replaceAll('`', '') }));
    this.use(engine, model, fits);
    this.engine = engine;
    this.standing = { is: 'ready' };
  }

  private useFile(file: FromFile): void {
    this.file = file;
    this.ofPages.clear();
    this.ties = file.saved.ties;
    this.weekStart = file.saved.weekStart;
    if (file.saved.whatIf) this.whatIf = file.saved.whatIf;
    this.missing = file.saved.missing ?? [];
    this.colors = new Map(Object.entries(file.saved.colors ?? {}));
    this.standing = { is: 'ready' };
  }

  /** What the page knows from the model that the engine has. */
  private use({ metrics, sentences }: PageModule, view: ModelView, fits: MetricLink[]): void {
    const dates = metrics.dates();
    this.setWhatIf(whatIfOf(view));
    this.metrics = this.asksOf(metrics);
    this.ties = tiesOf(view, dates, (from, to) => isWrittenAlike(metrics, from, to));
    this.names = sentences.list();
    this.titles.clear();
    this.last = lastDay(metrics, Object.values(dates));
    const week = /^\s*calendar\b.*?\bweek:(\w+)/im.exec(view.metrics ?? '')?.[1]?.toLowerCase();
    // A week begins on Monday where the model says nothing else, as in the metrics engine.
    this.weekStart = DAYS.findIndex((day) => day.startsWith(week?.slice(0, 3) ?? 'mon'));
    const fields = this.names.fields.filter(({ field }) => !isScenario(field));
    this.model = { view, about: new About(metrics, view, this.shapes, fields, fits) };
  }

  /** Another model over the same rows, as it is after somebody changed a metric here. */
  take = (view: ModelView, stamp: string | null): void => {
    this.stamp = stamp;
    // What is being loaded can be from before the change.
    if (!this.engine || this.loading || view.metrics === undefined) return void this.start();
    try {
      this.use(this.engine, view, this.engine.metrics.model(view.metrics));
    } catch {
      return void this.start();
    }
    this.plans.clear();
    this.plan();
    this.changed();
  };

  // What the page reads.

  getStanding = (): Standing => this.standing;
  /** Why some widgets of the page wait for their data, if any do. The others have their numbers. */
  getWaiting = (): string => {
    const waits = new Set([...this.plans.values()].flatMap(({ plan }) => waitsIn(plan)));
    const all = this.missing.filter(({ name }) => waits.has(name));
    return all.map(({ says }) => says).join(' ');
  };
  /** Some widgets do not show the numbers of now yet. */
  get isBusy(): boolean {
    return this.loading || this.working || this.stale.length > 0;
  }
  /** What is picked in the widgets, for the line at the top. A filter says itself what it holds. */
  getBar = (): Narrowed[] => this.bar;
  getNames = (): SentenceNames => this.names;
  /** Null while there is no data. */
  getModel = (): Model | null => this.model;
  /** What draws the charts. It is there as soon as anything has numbers. */
  getCharts = (): PageCharts | undefined => this.charts;
  /** The sign that stands with an amount of money, where the model says which. */
  getMoney = (): string | undefined => this.file?.saved.money ?? this.model?.about.money;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  get = (id: string): Drawn => this.drawn.get(id) ?? WAITING;
  subscribeTo = (id: string, listener: () => void): (() => void) => {
    const all = this.ofWidget.get(id) ?? new Set();
    this.ofWidget.set(id, all.add(listener));
    return () => all.delete(listener);
  };
  /** The sentences, once there is something that they can speak of. */
  get sentences(): PageModule['sentences'] | undefined {
    return this.engine?.sentences;
  }
  /** Whether the page has something that needs data. */
  get needsData(): boolean {
    return this.widgets.some(({ fields }) => fields.type !== 'words');
  }
  /** Whether something on the page can be picked, which is when the line at its top has its room. */
  get canPick(): boolean {
    // Before the sentences can be read, their words say it, so that the page does not move once they are.
    if (this.standing.is === 'loading')
      return this.widgets.some(
        ({ fields }) =>
          fields.type === 'filter' || / by (?!.* as a big number\b)/.test(text(fields.sentence)),
      );
    const isPicked = ({ plan }: { plan: Plan }) =>
      plan.is === 'filter' || (plan.is === 'data' && plan.kind !== 'number');
    return [...this.plans.values()].some(isPicked) || this.usedHere().length > 0;
  }

  private publish(id: string, drawn: Drawn): void {
    this.drawn.set(id, drawn);
    this.ofWidget.get(id)?.forEach((listener) => listener());
  }
  private changed(): void {
    this.bar = this.barOf();
    const thing = this.thing();
    const { subject } = this;
    if (thing === undefined) this.subject = null;
    else if (!subject || keyOf(subject.thing) !== keyOf(thing) || this.about !== this.subjectOf)
      this.subject = { name: fieldName(this.about!), thing };
    this.subjectOf = this.about;
    for (const listener of this.listeners) listener();
  }

  // The page and its sentences.

  /** The widgets of the open page, in the order in which they are read, and the field that it is about. */
  show(page: string, widgets: Shown[], about?: MetricField): void {
    const isNew = page !== this.page || about !== this.about;
    // Another shop is no region.
    if (page === this.page && about !== this.about) delete this.reading.thing;
    this.page = page;
    this.about = about;
    this.widgets = withLines(widgets);
    if (isNew) this.plans.clear();
    if (this.plan() || isNew) this.changed();
  }

  private get reading(): Reading {
    let reading = this.readings.get(this.page);
    if (!reading) {
      reading = { held: new Map(), clicks: NOTHING, tables: new Map(), along: [] };
      this.readings.set(this.page, reading);
    }
    return reading;
  }

  /** Reads what changed. Moving a widget changes nothing here. */
  private plan(): boolean {
    if (this.standing.is === 'loading') return false;
    const next = new Map<string, { fields: Shown['fields']; plan: Plan }>();
    let isSame = this.plans.size === this.widgets.length;
    const own: string[] = [];
    // Whether a widget waits can also be up to a filter beside it.
    const all = this.isMissing ? this.plansOf(this.widgets, this.about) : undefined;
    for (const { id, fields } of this.widgets) {
      const had = this.plans.get(id);
      if (!all && had?.fields === fields) next.set(id, had);
      else {
        const plan = all?.get(id) ?? this.planOf(id, fields);
        // The next letter of some words asks for no number again.
        const isAlike = had && JSON.stringify(had.plan) === JSON.stringify(plan);
        next.set(id, { fields, plan: isAlike ? had.plan : plan });
        if (!isAlike) {
          own.push(id);
          isSame = false;
        }
      }
    }
    for (const id of this.plans.keys())
      if (!next.has(id)) {
        this.drawn.delete(id);
        this.answers.delete(id);
        this.grids.delete(id);
      }
    this.plans = next;
    this.settle();
    if (isSame) return false;
    if (this.file && this.standing.is === 'ready') {
      const own = this.ofPages.get(this.page) ?? this.asksOf(this.file.metrics(this.page));
      this.ofPages.set(this.page, own);
      this.metrics = own;
    }
    const askers = [...next.values()].flatMap(({ plan }) => (plan.is === 'data' ? plan.asker : []));
    this.asked = this.standing.is === 'ready' ? pageOf(askers, this.ties, this.metrics) : undefined;
    // A new filter, or one that is gone, changes the others.
    this.refresh(own);
    return true;
  }

  private planOf(id: string, fields: Shown['fields']): Plan {
    if (this.file && this.standing.is === 'ready')
      return this.file.saved.plans[id] ?? { is: 'nothing', drawn: WAITING };
    const { type } = fields;
    if (type === 'words') {
      const within = inWords(text(fields.words)).map((inner): Within => {
        const own = { question: { metrics: [{ name: LAST, is: inner }] } };
        if (this.standing.is === 'none') return { inner, said: own };
        try {
          return { inner, said: this.engine!.sentences.said(inner) };
        } catch (error) {
          if (error instanceof SentenceError)
            return { inner, said: own, problem: error.problem.message };
          throw error;
        }
      });
      const of = text(fields.of);
      return { is: 'words', within, ...leavesOf(fields), ...(of && { of }) };
    }
    if (this.standing.is === 'none')
      return { is: 'nothing', drawn: { is: 'nothing', about: true } };
    const { sentences } = this.engine!;
    try {
      const view = sentences.read(text(fields.sentence));
      const [problem] = view.problems;
      if (problem) return this.unread(problem, view.title);
      if ('filter' in view.sentence) return this.filterOf(view, fields.start);
      if ('set' in view.sentence) return this.inputOf(view.sentence.set);
      const drawing = sentences.draw(view.text);
      const isCross = CROSSED.includes(drawing.id);
      const isChart = CHARTS.includes(drawing.id);
      const isDivided = drawing.columns.some(({ role }) => role === 'each');
      if (isChart || (isCross && !isDivided))
        return chartPlan({ id, ...leavesOf(fields) }, drawing, settingsOf(fields), {
          isCross,
          ends: this.endsOf(drawing.question),
        });
      if (drawing.id !== 'number' && drawing.id !== 'table')
        return { is: 'nothing', drawn: { is: 'nothing', yet: true, title: drawing.title } };
      const settings = { ...drawing.settings, ...settingsOf(fields) };
      const plan = dataOf({ id, ...leavesOf(fields) }, drawing.id, view, drawing, settings);
      const isTrend = plan.is === 'data' && !!plan.beside;
      const ends = isTrend || rulesOf(settings).length ? this.endsOf(drawing.question) : undefined;
      return ends && plan.is === 'data' ? { ...plan, ends } : plan;
    } catch (error) {
      if (error instanceof SentenceError) return this.unread(error.problem);
      throw error;
    }
  }

  // Tables that are missing.

  private get isMissing(): boolean {
    return this.missing.length > 0 && !this.file && this.standing.is === 'ready';
  }

  /** What cannot be read in a sentence. A name can be that of a field in a table that is missing. */
  private unread(problem: SentenceError['problem'], title?: string): Plan {
    const isOfField = problem.code === 'unknown_field' || problem.code === 'two_meanings';
    if (!isOfField || !this.isMissing) return says(problem.message, title);
    const waits = this.missing.map(({ name }) => name);
    const has = waits.length > 1 ? 'have' : 'has';
    const words = `${problem.message} It may be in ${waits.join(' or ')}, which ${has} no data yet.`;
    return { ...says(words, title), waits };
  }

  /** The missing tables without which a question has no answer. The metrics engine knows, also of links and dates. */
  private lacks(question: MetricQuestion): string[] {
    try {
      this.metrics.ask(question);
      return [];
    } catch (error) {
      const problem = problemOf(error);
      if (!problem) throw error;
      if (problem.code !== 'no_data') return [];
      const lacks = (name: string) =>
        problem.message.includes(`The rows of ${name} are not there yet.`);
      return this.missing.flatMap(({ name }) => (lacks(name) ? name : []));
    }
  }

  /** Those of some missing tables that the links of the model lead to from the tables of a metric. */
  private ledTo(metric: Metric, names: string[]): string[] {
    const line = typeof metric === 'string' ? metric : `${LAST} = ${metric.is}`;
    const all = new Set(this.metrics.describe(line).tables.map((name) => name.toLowerCase()));
    const tableIn = (fields: MetricField[]) =>
      fields.map(tableOf).find((table) => table !== 'calendar');
    // A set goes on with what is added meanwhile.
    for (const table of all)
      for (const { from, to, both } of this.model!.view.links) {
        if (tableIn(from) === table) all.add(tableIn(to) ?? table);
        if (both && tableIn(to) === table) all.add(tableIn(from) ?? table);
      }
    return names.filter((name) => all.has(name.toLowerCase()));
  }

  /**
   * The plans of a page while tables are missing. What needs one of them waits. So does what a filter of the page would
   * change through one, since its number would be that of everything.
   */
  private plansOf(widgets: Shown[], about?: MetricField): Map<string, Plan> {
    const plans = new Map(widgets.map(({ id, fields }) => [id, this.planOf(id, fields)]));
    if (!this.isMissing) return plans;
    const all = this.missing.map(({ name }) => name);
    const filters = [...plans.values()].flatMap((plan) =>
      plan.is === 'filter' && !isScenario(plan.by.field)
        ? [plan.as === 'date range' && isCalendar(plan.by.field) ? 'Calendar[Date]' : plan.by.field]
        : [],
    );
    const narrows = [...(about ? [about] : []), ...filters];
    // One that cannot be read can hold something from the start, and nobody sees what it would change.
    const isHidden = widgets.some(({ id, fields: { type, start } }) => {
      const plan = plans.get(id)!;
      const holds = Array.isArray(start) ? start.length > 0 : !!start;
      return type === 'filter' && plan.is === 'nothing' && holds;
    });
    const waitsFor = (asker: Asker, beside?: MetricQuestion): string[] => {
      const own = [asker.question, ...(beside ? [beside] : [])].flatMap((one) => this.lacks(one));
      if (own.length) return own;
      return asker.question.metrics.flatMap((metric) => {
        const through = narrows
          .filter((field) => !leavesOut(asker, [{ field }], this.ties))
          .flatMap((field) => {
            const gone = all.filter((name) => name.toLowerCase() === tableOf(field));
            return gone.length
              ? this.ledTo(metric, gone)
              : this.lacks({ metrics: [metric], by: [field], limit: 1 });
          });
        return [...through, ...(isHidden ? this.ledTo(metric, all) : [])];
      });
    };
    for (const [id, plan] of plans)
      if (plan.is === 'data') {
        const waits = waitsFor(plan.asker, plan.beside);
        if (waits.length) plans.set(id, waiting(waits, plan.drawing.title));
      } else if (plan.is === 'words') {
        const within = plan.within.map((one) => {
          const waits = waitsFor(askerOf(id, plan, one));
          return waits.length ? { ...one, waits: [...new Set(waits)] } : one;
        });
        plans.set(id, { ...plan, within });
      }
    const askers = [...plans.values()].flatMap((plan) => (plan.is === 'data' ? plan.asker : []));
    const page = pageOf(askers, this.ties, this.metrics);
    for (const [id, plan] of plans) {
      const question = plan.is === 'filter' && this.questionOf(plan, page);
      const waits = question ? this.lacks(question) : [];
      if (plan.is === 'filter' && waits.length) plans.set(id, waiting(waits, plan.name));
    }
    return plans;
  }

  /**
   * Until when the metrics of a table over time have data, if its last period is not over. The engine says so itself
   * when it has to compare that period with the one before. Only what adds up over the days is too low until then.
   */
  private endsOf({ metrics, by }: MetricQuestion): Ends | undefined {
    if (!by?.length) return undefined;
    const ends: Ends = {};
    for (const metric of metrics) {
      const { name, is } = typeof metric === 'string' ? { name: metric, is: metric } : metric;
      if (!this.addsOverTime(is)) continue;
      try {
        const before = { name: LAST, is: `(${is}) AT PREVIOUS PERIOD` };
        const { notes } = this.metrics.ask({ metrics: [before], by });
        const until = notes.find(({ code }) => code === 'part_period')?.until;
        if (until) ends[name] = until;
      } catch (error) {
        // A table by shop has no period before.
        if (!problemOf(error)) throw error;
      }
    }
    return Object.keys(ends).length ? ends : undefined;
  }

  /** Whether a formula only adds rows up, so that it grows with every day. A rate or an average does not. */
  private addsOverTime(formula: string): boolean {
    const read = (text: string): Expr => {
      const line = this.engine!.metrics.read(`${LAST} = ${text}`);
      return 'metric' in line ? (line.metric as { is: Expr }).is : { text };
    };
    const adds = (x: Expr, within: string[]): boolean => {
      if ('aggregate' in x) return x.aggregate.what === 'sum' || x.aggregate.what === 'count';
      if ('name' in x) {
        const name = x.name.toLowerCase();
        if (within.includes(name)) return false;
        return adds(read(this.metrics.describe(x.name).is), [...within, name]);
      }
      if ('minus' in x) return adds(x.minus, within);
      if ('where' in x) return adds(x.where[0], within);
      if ('at' in x) return adds(x.at[0], within);
      if ('call' in x) return x.call[0] !== 'if' && adds(x.call[1][0]!, within);
      if (!('two' in x)) return false;
      const [op, a, b] = x.two;
      if (op === '+' || op === '-') return adds(a, within) && adds(b, within);
      if (op !== '*' && op !== '/') return false;
      return (adds(a, within) && 'number' in b) || (op === '*' && 'number' in a && adds(b, within));
    };
    try {
      return adds(read(formula), []);
    } catch (error) {
      if (!problemOf(error)) throw error;
      return false;
    }
  }

  private filterOf({ sentence, title }: SentenceView, start: unknown): Plan {
    if (!('filter' in sentence)) return says(title);
    const { by, as: asked, where } = sentence.filter;
    const kind = this.names.fields.find((one) => fieldKey(one.field) === fieldKey(by.field))?.kind;
    const isDate = kind === 'date' || kind === 'datetime';
    const isAmount = !isCalendar(by.field) && (kind === 'number' || kind === 'decimal');
    const as = (asked ??
      (isDate && !by.each && /\[date\]$/i.test(by.field)
        ? 'date range'
        : isAmount
          ? 'slider'
          : 'menu')) as FilterDrawn['as'];
    if (as === 'slider' && !isAmount)
      return says(`${fieldName(by.field)} has no amounts, so it cannot be a slider.`);
    if (as === 'date range' && !isDate)
      return says(`${fieldName(by.field)} has no dates, so it cannot be a date range.`);
    let conditions: MetricFilter[] = [];
    if (where?.length) {
      // The conditions of a sentence become those of a question only when it asks for something.
      const { sentences } = this.engine!;
      const [metric] = this.names.metrics;
      if (metric) {
        const show = { metrics: [{ metric: metric.name }], by: [], chart: 'big number', where };
        conditions = sentences.draw(sentences.write({ show }).text).question.where ?? [];
      }
    }
    return {
      is: 'filter',
      by,
      as,
      name: fieldName(by.field),
      where: conditions,
      start: startOf(as, start),
    };
  }

  private inputOf({ input: name, as }: SentenceSet): Plan {
    const input = this.whatIf.inputs.find((one) => alike(one.name, name));
    return input ? { is: 'input', input, as: (as ?? 'slider') as InputAs } : says(name);
  }

  // What if.

  private setWhatIf(now: WhatIf): void {
    this.whatIf = now;
    this.goesBy.clear();
    // What was moved stays where it still can be.
    for (const [name, value] of this.moved) {
      const input = now.inputs.find((one) => one.name === name);
      if (!input || value < input.lowest || value > input.highest || value === input.start)
        this.moved.delete(name);
    }
  }

  /** The inputs that a metric or a formula goes by, itself included. */
  private inputsOf(metrics: Pick<PageMetrics, 'describe'>, metric: Metric): string[] {
    const line = typeof metric === 'string' ? metric : `${LAST} = ${metric.is}`;
    let own = this.goesBy.get(line);
    if (!own) {
      try {
        own = metrics.describe(line).inputs ?? [];
      } catch {
        // The question itself says what is wrong with it.
        own = [];
      }
      this.goesBy.set(line, own);
    }
    return own;
  }

  /**
   * Asks with the inputs where the reader has them. A question names only those that it goes by, so the answers of all
   * others are still remembered.
   */
  private asksOf(metrics: Asks): Asks {
    const known = remembering(metrics);
    const from = (all: Metric[], { by, where }: Pick<MetricQuestion, 'by' | 'where'>) => {
      if (!this.moved.size || (!comparesScenarios({ by }) && isSettled(where))) return {};
      const conditions = (where ?? []).filter((one) => typeof one === 'string').join(' ');
      const words = new Set(conditions.toLowerCase().match(/\w+/g));
      const used = new Set(all.flatMap((metric) => this.inputsOf(known, metric)));
      const own = [...this.moved].filter(
        ([name]) => used.has(name) || words.has(name.toLowerCase()),
      );
      return own.length ? { inputs: Object.fromEntries(own) } : {};
    };
    return {
      describe: known.describe,
      ask: (question) => {
        this.lastAsked = { ...question, ...from(question.metrics, question) };
        return known.ask(this.lastAsked);
      },
      behind: (which) => metrics.behind({ ...which, ...from([which.metric], which) }),
      seek: (which) => metrics.seek(which),
    };
  }

  /** The scenario that is picked on this page. Without one, the inputs are where the reader has them. */
  private get picked(): string | undefined {
    const { along, clicks } = this.reading;
    const values = [...along, ...this.allHeld()].flatMap((one) =>
      'held' in one && isScenario(one.by.field) && one.held.is === 'values' ? one.held.values : [],
    );
    const all = [...along.flatMap((one) => ('marks' in one ? [one] : [])), ...clicks.now];
    const pressed = all.flatMap(({ marks }) =>
      marks.flat().flatMap(({ level, value }) => (isScenario(level.field) ? [value] : [])),
    );
    const [one, other] = new Set([...values, ...pressed].map(String));
    return other === undefined && one !== YOURS ? one : undefined;
  }
  private setOf = (scenario: string): Record<string, number> =>
    this.whatIf.scenarios.find((one) => alike(one.name, scenario))?.set ?? {};
  private valueOf(input: Input): number {
    const { picked } = this;
    const own = picked === undefined ? this.moved.get(input.name) : this.setOf(picked)[input.name];
    return own ?? input.start;
  }

  /** Moves an input. From a scenario that was picked, the others come along, and it is the reader's own from then on. */
  move(name: string, to: number): void {
    const input = this.whatIf.inputs.find((one) => one.name === name);
    if (!input) return;
    const { picked } = this;
    if (picked !== undefined) {
      this.moved.clear();
      for (const [one, value] of Object.entries(this.setOf(picked))) this.moved.set(one, value);
      this.letScenario();
    }
    this.moved.set(name, Math.min(input.highest, Math.max(input.lowest, to)));
    // One that is back at its start was not moved.
    for (const one of this.whatIf.inputs)
      if (this.moved.get(one.name) === one.start) this.moved.delete(one.name);
    this.refresh();
    this.changed();
  }
  /** Lets go of the scenario that is picked, but for what is picked in one widget. */
  private letScenario(but?: string): void {
    for (const { plan } of this.plans.values())
      if (plan.is === 'filter' && isScenario(plan.by.field))
        this.reading.held.set(Numbers.keyOf(plan.by, plan.as), { is: 'values', values: [] });
    this.reading.along = this.reading.along.filter((one) =>
      'held' in one
        ? !isScenario(one.by.field)
        : !one.marks.flat().some(({ level }) => isScenario(level.field)),
    );
    for (const { widget, marks } of this.reading.clicks.now)
      for (const mark of widget === but ? [] : marks)
        if (mark.some(({ level }) => isScenario(level.field)))
          this.reading.clicks = remove(this.reading.clicks, widget, mark);
  }

  getWhatIf = (): WhatIf => this.whatIf;
  /** What the reader moved, to be saved as a scenario. */
  getMoved = (): Record<string, number> => Object.fromEntries(this.moved);
  get hasMoved(): boolean {
    return this.moved.size > 0 && this.picked === undefined;
  }
  /** Whether the inputs are where no scenario has them yet. */
  get isNewScenario(): boolean {
    const own = JSON.stringify(this.whatIf.inputs.map((one) => this.valueOf(one)));
    const has = ({ set }: Scenario) =>
      JSON.stringify(this.whatIf.inputs.map(({ name, start }) => set[name] ?? start)) === own;
    return this.hasMoved && !this.whatIf.scenarios.some(has);
  }
  /** Once it is saved, a page that can pick a scenario has this one picked. Elsewhere the inputs stay where they are. */
  hasSaved(scenario: string): void {
    const filter = [...this.plans].find(
      ([, { plan }]) => plan.is === 'filter' && isScenario(plan.by.field),
    );
    if (!filter) return;
    this.moved.clear();
    this.hold(filter[0], { is: 'values', values: [scenario] });
  }

  /** The inputs that something on the page goes by. */
  private usedHere(): Input[] {
    if (this.standing.is !== 'ready' || !this.whatIf.inputs.length) return [];
    const metricsIn = (plan: Plan): Metric[] =>
      plan.is === 'data'
        ? plan.asker.question.metrics
        : plan.is === 'words'
          ? plan.within.flatMap(({ said }) => said.question.metrics)
          : [];
    const used = new Set(
      [...this.plans.values()].flatMap(({ plan }) =>
        metricsIn(plan).flatMap((metric) => this.inputsOf(this.metrics, metric)),
      ),
    );
    return this.whatIf.inputs.filter(({ name }) => used.has(name));
  }

  /** The numbers of the page that go by an input, each once. */
  private aimsOf(input: Input): { aim: Aim; metric: Metric }[] {
    const all = new Map<string, { aim: Aim; metric: Metric }>();
    for (const { plan } of this.plans.values()) {
      if (plan.is !== 'data') continue;
      const { metrics } = plan.drawing.question;
      const looks = plan.drawing.columns.slice(-metrics.length);
      metrics.forEach((metric, i) => {
        const id = typeof metric === 'string' ? metric : metric.is;
        const isInput = this.whatIf.inputs.some(({ name }) => name === id);
        if (isInput || all.has(id)) return;
        if (!this.inputsOf(this.metrics, metric).includes(input.name)) return;
        const { label, format } = looks[i]!;
        all.set(id, { aim: { id, name: label, ...(format && { format }) }, metric });
      });
    }
    return [...all.values()];
  }

  /**
   * Moves an input to where a number of the page is a target, with the filters of now. What it says is for the reader.
   * Where nothing gets there, the input goes to what comes nearest.
   */
  reach(name: string, aim: string, goal: number): string {
    const input = this.whatIf.inputs.find((one) => one.name === name);
    const found = input && this.aimsOf(input).find((one) => one.aim.id === aim);
    if (!input || !found) return NO_DATA;
    const now = this.follow({ id: 'target', question: { metrics: [found.metric] } });
    if (now.problem) return now.problem.message;
    const money = this.getMoney();
    const amount = (n: number) => numberText(n, found.aim.format, { ...(money && { money }) });
    try {
      const question = this.lastAsked!;
      const { best, reached, flat, jumps } = this.metrics.seek({ question, input: name, goal });
      if (!best) return `${found.aim.name} has no number here.`;
      if (flat) return `${found.aim.name} does not change with ${input.label} here.`;
      const [at, is] = best;
      this.move(name, at);
      const where = `${input.label} at ${inputText(at, input, money)}`;
      if (reached) return `${where} gives ${amount(is)}.`;
      return jumps
        ? `It jumps past ${amount(goal)}. ${where} comes nearest, with ${amount(is)}.`
        : `It cannot get to ${amount(goal)}. ${where} comes nearest, with ${amount(is)}.`;
    } catch (error) {
      const problem = problemOf(error);
      if (!problem) throw error;
      return problem.message;
    }
  }

  // What somebody picks.

  /** Two filters over one field are one. */
  private static keyOf = ({ field, each }: SentenceGroup, as: string): string =>
    as === 'date range' && isCalendar(field) ? 'dates' : `${fieldKey(field)} ${each ?? ''}`;

  private heldBy(plan: Plan & { is: 'filter' }): Held | undefined {
    return this.reading.held.get(Numbers.keyOf(plan.by, plan.as)) ?? plan.start;
  }

  /** Everything that filters hold now, each with its key. Filters that are not on the page hold nothing. */
  private allHeld(): { key: string; name: string; by: SentenceGroup; held: Held }[] {
    const all = new Map<string, { key: string; name: string; by: SentenceGroup; held: Held }>();
    for (const { plan } of this.plans.values()) {
      if (plan.is !== 'filter') continue;
      const key = Numbers.keyOf(plan.by, plan.as);
      const held = this.heldBy(plan);
      if (held && !isEmpty(held) && !all.has(key))
        all.set(key, { key, name: plan.name, by: plan.by, held });
    }
    return [...all.values()];
  }

  private chosen(but?: string): Chosen[] {
    const thing = this.thing();
    const along = this.reading.along.flatMap((one) =>
      'marks' in one ? chosenMarks(one.key, one.marks) : this.chosenBy(one),
    );
    return [
      ...(thing === undefined ? [] : [chosenValues(ABOUT, { field: this.about! }, [thing])]),
      ...along,
      ...this.allHeld().flatMap((one) => (one.key === but ? [] : this.chosenBy(one))),
    ];
  }

  private chosenBy({ key, by, held }: { key: string; by: SentenceGroup; held: Held }): Chosen[] {
    if (isEmpty(held)) return [];
    const { field, each } = by;
    if (held.is === 'values')
      return [chosenValues(key, { field, ...(each && { each }) }, held.values)];
    const filter = this.heldAs(field, held);
    return filter ? [chosenBy(key, filterField(by, held), filter)] : [];
  }

  /** What a filter holds, as it goes into a question. */
  private heldAs(field: MetricField, held: Exclude<Held, { is: 'values' }>): MetricFilter | null {
    if (held.is === 'span') return held.span && spanFilter(field, held.span);
    if (held.is === 'letters') return containsFilter(field, held.typed);
    if (!held.pick) return null;
    const { from, to } = this.datesOf(field, held.pick) ?? { from: NEVER, to: NEVER };
    return `${isCalendar(field) ? 'Calendar[Date]' : field} BETWEEN ${from} AND ${to}`;
  }

  private dayOf(field: MetricField): MetricDay | undefined {
    if (this.file) return this.file.saved.days[fieldKey(field)]?.last;
    if (isCalendar(field)) return this.last?.day;
    return lastDay(this.metrics, [field])?.day;
  }

  private datesOf(field: MetricField, pick: DatePick): Dates | null {
    const day = this.dayOf(field);
    if (!day) return null;
    if (this.file) {
      const period = periodOf(pick);
      if (!period) return datesOf(pick, day);
      return this.file.saved.days[fieldKey(field)]!.periods[period] ?? null;
    }
    const of = { name: LAST, is: `MAX(${isCalendar(field) ? this.last!.field : field})` };
    const question = datesQuestion(pick, day, of);
    return datesOf(pick, day, question ? this.metrics.ask(question) : undefined);
  }

  private nameOfHeld = (key: string): string => {
    if (key === ABOUT) return fieldName(this.about!);
    const held = [...this.allHeld(), ...this.reading.along].find((one) => one.key === key);
    if (held) return held.name;
    const plan = this.plans.get(key)?.plan;
    return plan?.is === 'data' ? plan.drawing.title : 'another widget';
  };

  /** The filters of the page that a widget could follow, and what is picked in others, each with whether it does. */
  followsOf({ id, fields }: Shown): Followed[] {
    const plan = this.plans.get(id)?.plan;
    if (this.standing.is !== 'ready' || !this.asked) return [];
    if (plan?.is !== 'data' && !(plan?.is === 'words' && plan.within.length)) return [];
    const page = this.asked;
    const { leaves = [] } = leavesOf(fields);
    const questions =
      plan.is === 'data' ? [plan.asker.question] : plan.within.map(({ said }) => said.question);
    const askers = questions.map((question): Asker => ({ id, leaves, question }));
    const all = new Map<string, Followed>();
    const add = (field: MetricField, name: string) => {
      const same = sameAs(this.ties)({ field });
      if (!askers.some((asker) => same.some((level) => page.reaches(asker, level.field)))) return;
      const on = !leavesOut(askers[0]!, [{ field }], this.ties);
      all.set(fieldKey(field), { field, name, on });
    };
    if (this.about) add(this.about, fieldName(this.about));
    for (const { plan: one } of this.plans.values())
      if (one.is === 'filter')
        add(
          one.as === 'date range' && isCalendar(one.by.field) ? 'Calendar[Date]' : one.by.field,
          one.name,
        );
    const isPicked = ({ plan: one }: { plan: Plan }) =>
      one.is === 'data' && one.kind !== 'number' && one.asker.id !== id;
    if ([...this.plans.values()].some(isPicked))
      all.set(CLICKS, { field: CLICKS, name: 'Clicks', on: !leaves.includes(CLICKS) });
    // What is left out of a filter that is gone can still be put back.
    for (const field of leaves)
      if (!all.has(fieldKey(field)) && field !== CLICKS)
        all.set(fieldKey(field), { field, name: fieldName(field), on: false });
    return [...all.values()];
  }

  /** The filter widgets of the page that change a widget. */
  controlsOf(id: string): string[] {
    const plan = this.plans.get(id)?.plan;
    if (plan?.is !== 'data' || !this.asked) return [];
    const { asked, ties } = this;
    const goesBy = new Set(
      plan.asker.question.metrics.flatMap((metric) => this.inputsOf(this.metrics, metric)),
    );
    return [...this.plans].flatMap(([control, { plan: one }]) => {
      if (one.is === 'input') return goesBy.has(one.input.name) ? control : [];
      if (one.is !== 'filter') return [];
      const field =
        one.as === 'date range' && isCalendar(one.by.field) ? 'Calendar[Date]' : one.by.field;
      const isLeft = leavesOut(plan.asker, [{ field }], ties);
      const isReached = sameAs(ties)({ field }).some((level) =>
        asked.reaches(plan.asker, level.field),
      );
      return isReached && !isLeft ? control : [];
    });
  }

  /** How the metrics of a widget are worked out. A saved file has no formulas. */
  formulasOf(id: string): { name: string; is: string }[] {
    const plan = this.plans.get(id)?.plan;
    const { model } = this;
    if (plan?.is !== 'data' || !model) return [];
    const { about } = model;
    const all = plan.asker.question.metrics.flatMap((metric) => {
      const wanted = (typeof metric === 'string' ? metric : metric.name).toLowerCase();
      const known = about.known.metrics.find(({ name }) => name.toLowerCase() === wanted);
      const is = known ? about.text(known.is) : typeof metric === 'string' ? null : metric.is;
      return is
        ? [{ name: known ? metricLabel(known) : (metric as { name: string }).name, is }]
        : [];
    });
    return [...new Map(all.map((one) => [one.name, one])).values()];
  }

  /** What the file of a widget leaves out, once it follows this or stops following it. */
  leavesWithout(fields: Shown['fields'], { field, on }: Followed): string[] {
    const leaves = leavesOf(fields).leaves ?? [];
    if (on) return [...leaves, field];
    const isIt = (one: string) =>
      field === CLICKS || one === CLICKS
        ? one === field
        : leavesOut({ id: '', question: { metrics: [] }, leaves: [one] }, [{ field }], this.ties);
    return leaves.filter((one) => !isIt(one));
  }

  private barOf(): Narrowed[] {
    if (!this.asked) return [];
    const along = this.reading.along.flatMap((one): Narrowed[] => {
      const { key: id, name } = one;
      if ('marks' in one) {
        const says = one.marks.map((mark) => mark.map(({ value }) => textOf(value)).join(', '));
        return [{ id, name, says: says.join(' or ') }];
      }
      return isEmpty(one.held) ? [] : [{ id, name, says: heldText(one.held) }];
    });
    const clicks = chipsOf(this.asked, this.reading.clicks).map(({ mark, text }, i) => ({
      ...{ id: String(i), name: nameOfMark(mark), says: text },
    }));
    // An input that has no widget here says at the top that it was moved.
    const isSet = ({ name }: Input) =>
      [...this.plans.values()].some(({ plan }) => plan.is === 'input' && plan.input.name === name);
    const moved = this.usedHere().filter((input) => this.moved.has(input.name) && !isSet(input));
    const inputs = (this.hasMoved ? moved : []).map((input) => ({
      id: `input ${input.name}`,
      name: input.label,
      says: inputText(this.moved.get(input.name)!, input, this.getMoney()),
    }));
    return [...inputs, ...along, ...clicks];
  }

  // Pages about one thing.

  /** What the page is about, if it is about one thing. */
  getSubject = (): Subject | null => this.subject;
  private subjectOf: MetricField | undefined;

  /** The fields that a page can be about: names, each once where several tables have it. */
  subjects(): { field: MetricField; name: string }[] {
    const many = new Set((this.ties.links ?? []).map(([from]) => fieldKey(from)));
    const fields = this.names.fields
      .filter(
        ({ kind, field }) =>
          kind === 'text' && !isCalendar(field) && !isScenario(field) && !many.has(fieldKey(field)),
      )
      .map(({ field }) => ({ field, name: fieldName(field) }));
    const isTwice = (name: string) => fields.filter((one) => one.name === name).length > 1;
    return fields.map(({ field, name }) => ({
      field,
      name: isTwice(name) ? `${name}, ${field.slice(0, field.lastIndexOf('['))}` : name,
    }));
  }

  /** How the things that a page can be about are asked for: each that has a row, whatever is picked. */
  private thingsQuestion(about: MetricField): MetricQuestion {
    const table = about.slice(0, about.lastIndexOf('['));
    const is = `COUNT(${isCalendar(about) ? this.last?.field : table})`;
    return choicesQuestion(about, { name: LAST, is });
  }

  /** Everything that the page can be about, for its menu. */
  things = (): { all: MetricValue[]; more: number } => {
    if (!this.about || this.standing.is !== 'ready' || !this.metrics) return { all: [], more: 0 };
    const question = this.file
      ? this.file.saved.things[this.page]
      : this.thingsQuestion(this.about);
    if (!question) return { all: [], more: 0 };
    try {
      const { rows, more } = this.metrics.ask(question);
      return { all: rows.flatMap(([value]) => (value === undefined ? [] : [value])), more };
    } catch (error) {
      // A field that is gone. The widgets say so themselves.
      if (!problemOf(error)) throw error;
      return { all: [], more: 0 };
    }
  };

  private thing(): MetricValue | undefined {
    if (!this.about || this.standing.is !== 'ready') return undefined;
    const { thing } = this.reading;
    if (thing) return thing.value;
    const { all } = this.things();
    return all.find((value) => value !== null) ?? all[0];
  }

  /** Another one of what the page is about. */
  turnTo(value: MetricValue): void {
    this.reading.thing = { value };
    this.refresh();
    this.changed();
  }

  /** Whether the page was opened from another one, which it can go back to. */
  get cameFrom(): CameFrom | undefined {
    return this.trail.at(-1)?.from;
  }
  get stepsIn(): number {
    return this.trail.length;
  }

  /**
   * The pages about something that a row or a number of a widget is about. A number that is in no row stands for what
   * is picked on the page, and so does the page itself, without a widget.
   */
  opensFrom(pages: PageOfFile[], at?: { widget: string; row: number | null }): Opens[] {
    if (this.standing.is !== 'ready') return [];
    const mark = this.markAt(at);
    return pages.flatMap(({ id: page, title, about }): Opens[] => {
      if (!about) return [];
      const thing = (mark && this.inMark(mark, about)) ?? this.pickedOf(about);
      if (!thing) return [];
      const isHere =
        page === this.page && this.subject && keyOf(this.subject.thing) === keyOf(thing.value);
      return isHere ? [] : [{ page, title, thing: thing.value, name: nameText(thing.value) }];
    });
  }

  private markAt(at: { widget: string; row: number | null } | undefined): Mark | undefined {
    const mark = at && at.row !== null ? this.numberAt(at.widget, at.row, 0).mark : [];
    return mark.length ? mark : undefined;
  }

  /**
   * What a number of a widget stands for, and which metric it is. In a table, `row` is a row and `metric` a column of
   * numbers. In a cross-tab the column is a value of the second field, and in a chart `row` is a category.
   */
  private numberAt(id: string, row: number | null, metric: number): { mark: Mark; metric: number } {
    const rows = this.answers.get(id)?.rows ?? [];
    const own = this.grids.get(id);
    if (!own) return { mark: row === null ? [] : (rows[row]?.mark ?? []), metric };
    const cells = row === null ? undefined : own.grid[row];
    const plan = this.plans.get(id)?.plan;
    const isCross = plan?.is === 'data' && plan.kind === 'cross';
    const cell = isCross ? cells?.[metric] : undefined;
    if (cell !== undefined) return { mark: rows[cell]!.mark, metric: 0 };
    const some = cells?.find((one) => one !== undefined);
    if (some === undefined) return { mark: [], metric: 0 };
    // A bar in a group is about the group too, and one of a small chart about what that chart is about.
    const parts = own.about.map((at) => rows[some]!.mark[at]);
    return { mark: parts.filter((part) => part !== undefined), metric: 0 };
  }

  /** Whether a level is what a page is about, also in another table. */
  private isAbout(level: Level, about: MetricField): boolean {
    const own = levelKey(levelOf(about));
    return sameAs(this.ties)(level).some((one) => levelKey(one) === own);
  }

  /**
   * What each thing of a page has one of, such as the region of a shop: the other fields of the table that a link leads
   * to for it. The thing says it already, and another shop is in another region.
   */
  private ofThing(about: MetricField): (level: Level) => boolean {
    const tableOf = (field: MetricField) => fieldKey(field).replace(/\[.*$/, '');
    const ends = new Set((this.ties.links ?? []).map(([, one]) => fieldKey(one)));
    const tables = sameAs(this.ties)(levelOf(about)).flatMap(({ field }) =>
      ends.has(fieldKey(field)) ? [tableOf(field)] : [],
    );
    return (level) => this.isAbout(level, about) || tables.includes(tableOf(level.field));
  }

  /** The one value that a mark has for what a page is about. */
  private inMark(mark: Mark, about: MetricField): { value: MetricValue } | undefined {
    for (const step of mark.flatMap(trailOf))
      if (!step.except && !isError(step.value) && this.isAbout(step.level, about))
        return { value: step.value };
    return undefined;
  }

  /** The one thing that is picked on the page of what another page is about. With two of them there is none. */
  private pickedOf(about: MetricField): { value: MetricValue } | undefined {
    /** What each filter and each widget leaves of them. */
    const found: MetricValue[][] = [];
    if (this.about && this.subject && this.isAbout(levelOf(this.about), about))
      found.push([this.subject.thing]);
    const ofMarks = (marks: Mark[]) => {
      const things = marks.map((mark) => this.inMark(mark, about));
      if (things.every((thing) => !!thing)) found.push(things.map(({ value }) => value));
    };
    for (const one of [...this.allHeld(), ...this.reading.along])
      if ('marks' in one) ofMarks(one.marks);
      else if (
        one.held.is === 'values' &&
        one.held.values.length &&
        this.isAbout(levelOfGroup(one.by), about)
      )
        found.push(one.held.values);
    for (const { marks } of this.reading.clicks.now) ofMarks(marks);
    const [first = [], ...others] = found;
    const left = new Map(first.map((value) => [keyOf(value), value]));
    for (const other of others) {
      const has = new Set(other.map(keyOf));
      for (const key of left.keys()) if (!has.has(key)) left.delete(key);
    }
    const [value] = left.values();
    return value !== undefined && left.size === 1 ? { value } : undefined;
  }

  /** What comes along to a page about something: every filter and pick, but for what the thing itself says. */
  private alongTo(about: MetricField, from: string | undefined, mark: Mark | undefined): Along[] {
    const along: Along[] = [];
    const isOfThing = this.ofThing(about);
    const add = (one: Along) => along.push({ ...one, key: `${along.length} along` });
    const marks = (all: Mark[]) => {
      // Of a shop and its month, the month is left.
      const [only, other] = all;
      const left = only && !other ? [only.filter(({ level }) => !isOfThing(level))] : all;
      const isSaid = left.every((one) => one.every(({ level }) => isOfThing(level)));
      if (!isSaid) add({ key: '', name: nameOfMark(left[0]!), marks: left });
    };
    if (this.about && this.subject && !this.isAbout(levelOf(this.about), about))
      marks([[{ level: levelOf(this.about), value: this.subject.thing }]]);
    // One that holds nothing comes along too: the filter of the other page can start with something.
    for (const { plan } of this.plans.values()) {
      if (plan.is !== 'filter' || this.isAbout(levelOfGroup(plan.by), about)) continue;
      const held = isOfThing(levelOfGroup(plan.by)) ? undefined : this.heldBy(plan);
      const { name, by, as } = plan;
      add({ key: '', name, by, as, held: held ?? NOTHING_HELD(as) });
    }
    for (const one of this.reading.along)
      if ('marks' in one) marks(one.marks);
      else if (!isOfThing(levelOfGroup(one.by))) add(one);
    // The numbers of a widget do not follow what is picked in it, so a row of it stands for itself alone.
    for (const { widget, marks: own } of this.reading.clicks.now)
      if (!(mark && widget === from)) marks(own);
    // The rest of the row, such as its month. What a shop was opened from is there, and what is in the shop is not.
    const rest = (mark ?? []).flatMap((part): Mark => {
      const trail = trailOf(part);
      const at = trail.findIndex(({ level }) => this.isAbout(level, about));
      return at < 0 ? [part] : trail.slice(Math.max(0, at - 1), at);
    });
    marks([rest]);
    return along;
  }

  /** Opens the page about something. The caller shows it. */
  openPage({ page, thing }: Opens, about: MetricField, from: CameFrom, row: number | null): void {
    const mark = from.widget === undefined ? undefined : this.markAt({ widget: from.widget, row });
    const along = this.alongTo(about, from.widget, mark);
    this.trail.push({ from, reading: this.reading });
    this.put(page, {
      ...{ held: new Map(), clicks: NOTHING, tables: new Map() },
      ...{ thing: { value: thing }, along },
    });
  }

  /** Goes back to where the page was opened from, which is as it was. The caller shows it. */
  goBack(): CameFrom | undefined {
    const last = this.trail.pop();
    if (last) this.put(last.from.page, last.reading);
    return last?.from;
  }

  /** Somebody goes to a page by its name. It shows what it showed, without what came along. */
  leaveFor(page: string): void {
    this.trail = [];
    const reading = this.readings.get(page);
    if (reading?.along.length) this.put(page, { ...reading, along: [] });
    else this.changed();
  }

  private put(page: string, reading: Reading): void {
    this.readings.set(page, reading);
    if (page !== this.page) return;
    this.settle();
    this.refresh();
    this.changed();
  }

  /** What came along for a filter that this page has too is held by that one, where it can be seen and changed. */
  private settle(): void {
    const { reading } = this;
    if (!reading.along.length) return;
    const own = new Map(
      [...this.plans.values()].flatMap(({ plan }) =>
        plan.is === 'filter' ? [[Numbers.keyOf(plan.by, plan.as), plan] as const] : [],
      ),
    );
    reading.along = reading.along.filter((one) => {
      if ('marks' in one) return true;
      const key = Numbers.keyOf(one.by, one.as);
      const plan = own.get(key);
      if (!plan || NOTHING_HELD(plan.as).is !== one.held.is) return true;
      reading.held.set(key, one.held);
      return false;
    });
  }

  /** What a filter widget holds from now on. */
  hold(id: string, held: Held): void {
    const plan = this.plans.get(id)?.plan;
    if (plan?.is !== 'filter') return;
    // One scenario is always picked. Where the reader has the inputs, nothing is held.
    if (isScenario(plan.by.field) && held.is === 'values') {
      const own = this.moved.size ? YOURS : BASE;
      held = { is: 'values', values: held.values.slice(-1).filter((name) => name !== own) };
      this.letScenario();
    }
    this.reading.held.set(Numbers.keyOf(plan.by, plan.as), held);
    // What was picked last counts: North from a table and South from a filter would leave nothing.
    if (!isEmpty(held))
      for (const { widget, marks } of this.reading.clicks.now)
        for (const mark of marks)
          if (isOnly(mark, plan.by.field))
            this.reading.clicks = remove(this.reading.clicks, widget, mark);
    this.refresh([id]);
    this.changed();
  }

  /** A press on a value of a table. The second one opens it. */
  pick(id: string, at: { row: number; column: number; add: boolean }): void {
    const part = this.answers.get(id)?.rows[at.row]?.mark[at.column];
    if (part) this.pickMark(id, [part], at.add);
  }
  private pickMark(id: string, mark: Mark, add: boolean): void {
    if (!this.asked) return;
    // One scenario holds at a time, and what was picked last counts.
    const isOne = mark.some((part) => isScenario(part.level.field));
    if (isOne) this.letScenario(id);
    this.toClicks(clickOn(this.asked, this.reading.clicks, id, mark, add && !isOne), id);
  }
  /** What a category of a chart, or a row of a cross-tab, stands for. */
  private categoryMark = (id: string, category: number): Mark =>
    this.numberAt(id, category, -1).mark;
  /** The same for a category of a chart, or a row of a cross-tab. Gives back whether that opened it. */
  pickCategory(id: string, category: number, add: boolean): boolean {
    const mark = this.categoryMark(id, category);
    if (!mark.length) return false;
    const opened = !add && this.pickHint(id, category) === OPEN;
    this.pickMark(id, mark, add);
    return opened;
  }
  /** What a click on a category does now, the same as `click` in `clicks/` does. Null for nothing. */
  pickHint(id: string, category: number): string | null {
    const mark = this.categoryMark(id, category);
    const plan = this.plans.get(id)?.plan;
    if (!mark.length || !this.asked || plan?.is !== 'data') return null;
    const own = this.reading.clicks.now.find((one) => one.widget === id);
    const isPicked = own?.marks.some((one) =>
      mark.every((part) => one.some((other) => partKey(other) === partKey(part))),
    );
    if (!own || !isPicked) return 'Filter the page';
    if (own.marks.length > 1) return 'Pick only this';
    // At the lowest level the next click does nothing, so nothing is promised.
    return opens(this.asked, plan.asker, mark, own.open) ? OPEN : null;
  }
  close(id: string, part: Part): void {
    this.toClicks(close(this.reading.clicks, id, part), id);
  }
  get canGoBack(): boolean {
    return this.reading.clicks.past.length > 0;
  }
  /** One step back. */
  back(): void {
    this.toClicks(back(this.reading.clicks));
  }

  private toClicks(clicks: Clicks, first?: string): void {
    if (clicks === this.reading.clicks) return;
    this.reading.clicks = clicks;
    this.refresh(first ? [first] : []);
    this.changed();
  }

  /** Takes one off that the line at the top has. */
  let(id: string): void {
    const input = this.whatIf.inputs.find(({ name }) => `input ${name}` === id);
    if (input) return this.move(input.name, input.start);
    const { along } = this.reading;
    if (along.some(({ key }) => key === id)) {
      this.reading.along = along.filter(({ key }) => key !== id);
      this.refresh();
      return this.changed();
    }
    const chip = this.asked && chipsOf(this.asked, this.reading.clicks)[Number(id)];
    if (chip) this.toClicks(remove(this.reading.clicks, chip.widget, chip.mark), chip.widget);
  }
  letAll(): void {
    for (const { id } of this.bar) if (id.startsWith('input ')) this.let(id);
    if (this.reading.along.length) {
      this.reading.along = [];
      this.reading.clicks = clear(this.reading.clicks);
      this.refresh();
      return this.changed();
    }
    this.toClicks(clear(this.reading.clicks));
  }

  /** How a reader has a table: its order, and how many rows. */
  sort(id: string, order: Order | null): void {
    this.reading.tables.set(id, { ...this.reading.tables.get(id), order });
    this.again(id);
  }
  more(id: string): void {
    const now = this.reading.tables.get(id);
    this.reading.tables.set(id, { ...now, limit: (now?.limit ?? FIRST) * 10 });
    this.again(id);
  }

  /** A field to begin a table or a filter with: the first with a few names in it, and not one with a code for each row. */
  firstField(): MetricField | undefined {
    const all = this.names.fields.filter(
      ({ kind, field }) => kind === 'text' && !isCalendar(field) && !isScenario(field),
    );
    let least: { field: MetricField; count: number } | undefined;
    for (const { field } of all) {
      const is = { name: 'shown_names', is: `COUNTUNIQUE(${field})` };
      const count = this.metrics.ask({ metrics: [is] }).rows[0]?.[0];
      if (typeof count !== 'number' || count < 2) continue;
      if (count <= FEW) return field;
      if (!least || count < least.count) least = { field, count };
    }
    return least?.field ?? all[0]?.field;
  }

  /** What people call a widget. One without a title of its own has only its sentence, which nobody would say. */
  nameOf = ({ name, fields }: { name: string; fields: Shown['fields'] }): string => {
    const sentence = text(fields.sentence);
    if (!this.engine || !sentence || name !== sentence) return name;
    let title = this.titles.get(sentence);
    if (title === undefined) {
      try {
        const view = this.engine.sentences.read(sentence);
        title = 'filter' in view.sentence ? fieldName(view.sentence.filter.by.field) : view.title;
      } catch {
        title = name;
      }
      this.titles.set(sentence, title);
    }
    return title;
  };

  /** What a number of a widget is called: Revenue, Airport. */
  nameOfNumber(id: string, row: number | null, metric: number): string | undefined {
    const shown = this.answers.get(id);
    const at = this.numberAt(id, row, metric).metric;
    const column = shown?.columns.filter((one) => 'metric' in one)[at];
    if (!shown || !column) return undefined;
    const groups = shown.columns.length - shown.columns.filter((one) => 'metric' in one).length;
    const isPlain = !this.grids.has(id);
    const values =
      row === null
        ? []
        : isPlain
          ? (shown.rows[row]?.values.slice(0, groups) ?? [])
          : this.numberAt(id, row, metric).mark.map(({ value }) => value);
    return [columnName(column), ...values.map((one) => nameText(one))].join(', ');
  }

  /** The columns of numbers that a table shows now. */
  numbersIn(id: string): NumberColumn[] {
    const drawn = this.get(id);
    const answer = drawn.is === 'table' ? drawn.asked.answer : undefined;
    if (drawn.is !== 'table' || !answer) return [];
    const all = answer.columns.flatMap((column, at) => {
      if (!('metric' in column)) return [];
      const { format } = column.metric;
      const look = drawn.looks[at];
      const values = answer.rows.map((row) => row[at]).filter((value) => typeof value === 'number');
      return {
        ...{
          name: columnName(column),
          label: look?.label ?? columnName(column),
          format: look?.format ?? format,
        },
        ...(answer.notes.some(({ code }) => code.startsWith('uneven')) && { isUneven: true }),
        ...(values.length > 0 && {
          // Rows can be too many to be arguments.
          ends: values.reduce<[number, number]>(
            ([low, high], n) => [Math.min(low, n), Math.max(high, n)],
            [Infinity, -Infinity],
          ),
        }),
      };
    });
    // The same metric twice, such as last year's, goes by what it is called.
    return all.map((one) =>
      all.filter(({ name }) => name === one.name).length > 1 ? { ...one, name: one.label } : one,
    );
  }

  /** The rows behind a number of a widget, or a sentence why there are none. */
  behind(id: string, row: number | null, metric: number): MetricRows | string {
    const plan = this.plans.get(id)?.plan;
    const shown = this.answers.get(id);
    if (this.standing.is !== 'ready' || plan?.is !== 'data' || !shown) return NO_DATA;
    const { mark, metric: which } = this.numberAt(id, row, metric);
    try {
      const found = this.metrics.behind({
        ...behind(plan.asker.question, shown, mark, which),
        limit: BEHIND,
      });
      const column = shown.columns.filter((one) => 'metric' in one)[which];
      return column ? this.usedFirst(found, column.metric.name) : found;
    } catch (error) {
      const problem = problemOf(error);
      if (!problem) throw error;
      return problem.message;
    }
  }

  /** The tables that the numbers of a widget come from. */
  tablesOf(id: string): string[] {
    const plan = this.plans.get(id)?.plan;
    if (plan?.is !== 'data' || this.standing.is !== 'ready') return [];
    const all = plan.asker.question.metrics.flatMap((one) => {
      try {
        return this.metrics.describe(typeof one === 'string' ? one : `${LAST} = ${one.is}`).tables;
      } catch {
        return [];
      }
    });
    return [...new Set(all)];
  }

  /** The rows with the fields first that the metric is made of. In a wide table they could be out of sight. */
  private usedFirst(found: MetricRows, metric: string): MetricRows {
    const used = new Set(this.usedIn(metric));
    const isUsed = (i: number) => used.has(fieldKey(found.fields[i]!));
    const all = found.fields.map((_, i) => i);
    const order = [...all.filter(isUsed), ...all.filter((i) => !isUsed(i))];
    return {
      ...found,
      fields: order.map((i) => found.fields[i]!),
      rows: found.rows.map((row) => order.map((i) => row[i]!)),
    };
  }

  /** The fields that a metric is made of. */
  private usedIn(metric: string): string[] {
    return this.file
      ? (this.file.saved.used[metric.toLowerCase()] ?? [])
      : [...this.madeOf(metric).used];
  }

  /**
   * The fields in a metric, whether it adds up from parts, as a median does not, and whether it leaves out rows by itself,
   * such as those of other days or without a condition.
   */
  private madeOf(metric: string): { used: Set<string>; addsUp: boolean; narrows: boolean } {
    const known = this.model?.about.known.metrics ?? [];
    const used = new Set<string>();
    const seen = new Set<string>();
    let [addsUp, narrows] = [true, false];
    const read = (part: unknown): void => {
      if (typeof part !== 'object' || !part) return;
      const { field, name, what } = part as { field?: unknown; name?: unknown; what?: unknown };
      if (['median', 'percentile', 'stdev', 'countunique'].includes(text(what))) addsUp = false;
      if ('reaching' in part || 'open_until' in part) addsUp = false;
      if (NARROWS.some((key) => key in part)) narrows = true;
      if (typeof field === 'string') used.add(fieldKey(field));
      if (typeof name === 'string') follow(name);
      for (const inner of Object.values(part)) read(inner);
    };
    const follow = (name: string) => {
      if (seen.has(name.toLowerCase())) return;
      seen.add(name.toLowerCase());
      read(known.find((one) => one.name.toLowerCase() === name.toLowerCase())?.is);
    };
    follow(metric);
    return { used, addsUp, narrows };
  }

  /**
   * All that a file of these pages needs in place of the model and the sentences, and what can be asked in it. It is
   * made here and not there, so that the file shows what the canvas shows.
   */
  forFile(pages: { id: string; about?: MetricField; widgets: Shown[] }[]): {
    saved: Saved;
    pages: AsksOf[];
    /** What the engine last said of the data that this is about. */
    stamp: string | null | undefined;
  } {
    const saved: Saved = {
      ...{ plans: {}, days: {}, used: {}, things: {} },
      ...{ ties: this.ties, weekStart: this.weekStart },
      ...(this.getMoney() && { money: this.getMoney()! }),
      ...(this.isMissing && {
        // How to get it is nothing for whoever reads the file.
        missing: this.missing.map(({ name }) => ({
          name,
          says: `The table ${name} had no data when this file was saved.`,
        })),
      }),
    };
    const needs = pages.some(
      ({ about, widgets }) =>
        about !== undefined ||
        widgets.some(({ fields }) => fields.type !== 'words' || inWords(text(fields.words)).length),
    );
    if (this.standing.is === 'loading')
      throw new Error('The data is still loading. Try again in a moment.');
    if (this.standing.is === 'none' && needs) throw new Error(this.standing.says);
    const asks = pages.map((page) => this.asksOn(page, saved));
    this.withThings(pages, asks, saved);
    const whatIf = this.whatIfOn(asks);
    if (whatIf.inputs.length) saved.whatIf = whatIf;
    if (this.colors.size) saved.colors = Object.fromEntries(this.colors);
    return { saved, pages: asks, stamp: this.stamp };
  }

  /** The inputs that something on these pages goes by, and what each scenario does to them. */
  private whatIfOn(pages: AsksOf[]): WhatIf {
    const all = pages.flatMap(({ askers }) => askers.flatMap(({ question }) => question.metrics));
    const used = new Set(all.flatMap((metric) => this.inputsOf(this.metrics, metric)));
    return {
      inputs: this.whatIf.inputs.filter(({ name }) => used.has(name)),
      scenarios: this.whatIf.scenarios.map(({ name, set }) => ({
        name,
        set: Object.fromEntries(Object.entries(set).filter(([input]) => used.has(input))),
      })),
    };
  }

  /** Adds what a page about one thing is asked beside its own widgets: for each thing, and with all that can come along. */
  private withThings(
    pages: { id: string; about?: MetricField }[],
    asks: AsksOf[],
    saved: Saved,
  ): void {
    type Filter = AsksOf['filters'][number];
    const key = (one: Filter) => `${levelKey(one)} ${one.free}`;
    const isIn = (all: Filter[], about: MetricField) =>
      all.some((one) => !one.free && this.isAbout(levelOfGroup(one), about));
    /** What can be picked on a page. */
    const can = asks.map(({ askers, filters }, i) => {
      const { about } = pages[i]!;
      const levels = askers.flatMap(({ still, question }) =>
        still ? [] : (question.by ?? []).flatMap((group) => this.under(levelOf(group))),
      );
      return [
        ...filters.map(({ start: _, ...one }) => one),
        ...levels.map((level) => ({ ...level, free: false })),
        ...(about ? [{ field: about, free: false }] : []),
      ];
    });
    const comes = new Map(asks.map(({ id }) => [id, new Map<string, Filter>()]));
    // A page can be opened from one that was opened itself, so this goes on until nothing is new.
    for (let isNew = true; isNew;) {
      isNew = false;
      for (const { id: to, about } of pages) {
        if (!about) continue;
        const own = comes.get(to)!;
        for (const [i, { id: from }] of asks.entries()) {
          const all = [...can[i]!, ...comes.get(from)!.values()];
          if (!isIn(all, about)) continue;
          for (const one of all) {
            if (own.has(key(one)) || this.isAbout(levelOfGroup(one), about)) continue;
            own.set(key(one), one);
            isNew = true;
          }
        }
      }
    }
    for (const [i, { id, about }] of pages.entries()) {
      if (!about) continue;
      const { askers, filters } = asks[i]!;
      const question = this.thingsQuestion(about);
      try {
        const { rows } = this.metrics.ask(question);
        const first = rows.find(([value]) => value !== null)?.[0] ?? rows[0]?.[0];
        saved.things[id] = question;
        askers.push({ id: ABOUT, question, still: true, ignores: true });
        const start = first !== undefined && { start: { field: about, is: [first] } };
        filters.push({ field: about, free: false, ...start });
      } catch (error) {
        if (!problemOf(error)) throw error;
        continue;
      }
      const has = new Set(filters.map(key));
      filters.push(...[...comes.get(id)!].flatMap(([key, one]) => (has.has(key) ? [] : one)));
    }
  }

  /** A level, and all that its values can be opened into. */
  private under(level: Level): Level[] {
    const own = fieldKey(level.field);
    const below = (this.ties.levels ?? []).flatMap((levels) => {
      const at = levels.findIndex((field) => fieldKey(field) === own);
      return at < 0 ? [] : levels.slice(at + 1).map((field) => ({ field }));
    });
    const times: Level[] = [];
    for (let next = finer(level); next; next = finer(next)) times.push(next);
    return [level, ...below, ...times];
  }

  private asksOn(
    { id, about, widgets }: { id: string; about?: MetricField; widgets: Shown[] },
    saved: Saved,
  ): AsksOf {
    const plans = [...this.plansOf(withLines(widgets), about)];
    const data = plans.flatMap(([, plan]) => (plan.is === 'data' ? plan.asker : []));
    const page = pageOf(data, this.ties, this.metrics);
    const askers: AsksOf['askers'] = [];
    const filters: AsksOf['filters'] = [];
    for (const [id, plan] of plans) {
      saved.plans[id] = plan;
      if (plan.is === 'data') {
        askers.push({ ...plan.asker, still: plan.kind === 'number' });
        if (plan.beside) askers.push({ ...plan.asker, question: plan.beside, still: true });
        for (const metric of plan.asker.question.metrics)
          if (typeof metric === 'string') saved.used[metric.toLowerCase()] ??= this.usedIn(metric);
      } else if (plan.is === 'words')
        for (const one of plan.within) {
          if (one.waits || one.problem) continue;
          askers.push({ ...askerOf(id, plan, one), still: true });
        }
      else if (plan.is === 'filter') {
        const { by, start } = plan;
        const question = this.questionOf(plan, page);
        if (question) {
          saved.plans[id] = { ...plan, question };
          askers.push({ id, question, still: true });
        }
        if (plan.as === 'date range') this.keepDays(by.field, saved.days);
        const values = start?.is === 'values' && start.values.length ? start.values : undefined;
        const own = start && start.is !== 'values' ? this.heldAs(by.field, start) : undefined;
        const first = values ? { ...by, is: values } : own;
        filters.push({
          field: start ? filterField(by, start) : by.field,
          ...(by.each && { each: by.each }),
          free: plan.as === 'date range' || plan.as === 'slider' || plan.as === 'search box',
          ...(first && { start: first }),
        });
      }
    }
    return { id, askers, filters };
  }

  private keepDays(field: MetricField, days: Saved['days']): void {
    const last = this.dayOf(field);
    if (!last) return;
    const periods: Record<string, Dates> = {};
    for (const unit of ['week', 'month', 'quarter', 'year'] as const)
      for (const pick of [{ this: unit }, { before: unit }]) {
        const dates = this.datesOf(field, pick);
        if (dates) periods[periodOf(pick)!] = dates;
      }
    days[fieldKey(field)] = { last, periods };
  }

  // Asking, one widget after the other.

  private refresh(first: string[] = []): void {
    this.queue([...new Set([...first, ...this.plans.keys()])]);
  }
  private again(id: string): void {
    this.queue([...new Set([id, ...this.stale])]);
  }
  private queue(ids: string[]): void {
    this.stale = ids;
    clearTimeout(this.slow);
    this.slow = setTimeout(() => {
      for (const id of this.stale) {
        const drawn = this.get(id);
        if ('asked' in drawn && !drawn.asked.waiting)
          this.publish(id, { ...drawn, asked: { ...drawn.asked, waiting: true } });
      }
    }, SLOW);
    if (!this.working) this.work();
  }

  /**
   * Asks for as many as fit in one turn, and gives the browser the next one. So the first are drawn while the others are
   * still asked, and a new pick begins at once with its own questions.
   */
  private work = (): void => {
    const start = performance.now();
    this.working = true;
    while (this.stale.length) {
      const id = this.stale.shift()!;
      const plan = this.plans.get(id)?.plan;
      if (plan) {
        let drawn: Drawn;
        try {
          drawn = this.draw(id, plan);
        } catch (error) {
          this.working = false;
          return this.stopped(error);
        }
        this.publish(id, drawn);
      }
      if (this.stale.length && performance.now() - start > TURN) {
        this.shareScales();
        return void giveWay(this.work);
      }
    }
    this.shareScales();
    clearTimeout(this.slow);
    this.working = false;
  };

  /** Charts that share a scale go by the numbers of all of them, so one that changed can change the others. */
  private shareScales(): void {
    if (!this.charts) return;
    const all = new Map<string, ChartAsked[]>();
    for (const { id } of this.widgets) {
      const drawn = this.get(id);
      if (drawn.is === 'chart' && drawn.charted) all.set(id, asksIn(drawn.charted));
    }
    const scales = sharedScales(this.charts, all);
    for (const id of all.keys()) {
      const drawn = this.get(id);
      const scale = scales.get(id);
      if (drawn.is !== 'chart' || String(drawn.scale) === String(scale)) continue;
      const { scale: _, ...rest } = drawn;
      this.publish(id, { ...rest, ...(scale && { scale }) });
    }
  }

  /** The module has failed. It starts anew once, from the same data. */
  private stopped(error: unknown): void {
    this.stale = [];
    clearTimeout(this.slow);
    this.engine = undefined;
    this.asked = undefined;
    if (!(error instanceof MetricsError)) console.error(error);
    if (this.restarted) {
      // It says whether there was too much data.
      this.isGone(error instanceof MetricsError ? error.message : FAILED);
      this.plans.clear();
      this.plan();
      return this.changed();
    }
    this.restarted = true;
    this.standing = { is: 'loading' };
    void this.start();
  }

  private follow(asker: Asker, but?: string, clicks = this.reading.clicks): Answered {
    // Scenarios side by side stay so, whichever of them the rest of the page shows.
    const isAll = comparesScenarios(asker.question);
    const chosen = this.chosen(but).filter(
      ({ levels }) => !isAll || !levels.some(({ field }) => isScenario(field)),
    );
    return showOne({ ...this.asked!, chosen }, asker, clicks);
  }
  private looseOf = ({ loose }: Answered): string[] => [
    ...new Set(loose.map(({ widget }) => this.nameOfHeld(widget))),
  ];

  private draw(id: string, plan: Plan): Drawn {
    switch (plan.is) {
      case 'nothing':
        return plan.drawn;
      case 'data':
        return this.drawData(id, plan);
      case 'filter':
        return this.drawFilter(plan);
      case 'input': {
        const { input, as } = plan;
        const from = this.picked;
        const aims = this.aimsOf(input).map(({ aim }) => aim);
        return { is: 'input', input, as, value: this.valueOf(input), aims, ...(from && { from }) };
      }
      case 'words':
        return this.drawWords(id, plan);
    }
  }

  private drawData(id: string, plan: Plan & { is: 'data' }): Drawn {
    const { asker, drawing, against, moved, settings, ends } = plan;
    const { title, columns } = drawing;
    if (plan.kind === 'chart' || plan.kind === 'cross') return this.drawChart(id, plan);
    this.grids.delete(id);
    if (plan.kind === 'number') {
      const shown = this.follow(asker);
      this.answers.set(id, shown);
      const trend = plan.beside && this.follow({ ...asker, question: plan.beside });
      return {
        is: 'number',
        ...{ title, against, moved, settings },
        look: columns.find(({ role }) => role === 'value'),
        asked: askedOf(shown),
        ...(trend && !trend.problem && { trend: trendOf(trend.rows, ends) }),
        loose: this.looseOf(shown),
      };
    }
    const own = this.reading.tables.get(id);
    const order = own?.order === undefined ? (drawing.question.order?.[0] ?? null) : own.order;
    const question: MetricQuestion = {
      ...asker.question,
      order: order ? [order] : [],
      limit: own?.limit ?? FIRST,
    };
    const shown = this.follow({ ...asker, question });
    this.answers.set(id, shown);
    return {
      is: 'table',
      ...{ title, settings, order, ends },
      asked: askedOf(shown),
      // An opened row can show another field than the sentence has.
      looks: columns.map((look, i) => {
        const now = shown.columns[i];
        const was = asker.question.by?.[i];
        const isOther =
          now && 'field' in now && was && fieldKey(now.field.name) !== fieldKey(nameIn(was));
        return isOther ? { ...look, label: fieldName(now.field.name) } : look;
      }),
      rowLooks: shown.rows.map(({ look, mark }) => ({
        aside: look === 'faded',
        // Where the table shows nothing but what is in one row, there is nothing to stand under.
        within: shown.path.every((one) => one.alone) ? 0 : Math.max(0, ...mark.map(depth)),
      })),
      path: shown.path,
      loose: this.looseOf(shown),
    };
  }

  private drawChart(id: string, plan: Plan & { is: 'data' }): Drawn {
    const { asker, drawing, own = {}, settings, ends, beside } = plan;
    const { title } = drawing;
    const shown = this.follow(asker);
    this.answers.set(id, shown);
    this.grids.delete(id);
    const asked = askedOf(shown);
    const { path } = shown;
    const loose = this.looseOf(shown);
    // An opened bar can show another field than the sentence has.
    const columns = drawing.columns.map((look, i): ChartColumn => {
      const now = shown.columns[i];
      return now && 'field' in now && path.length
        ? { ...look, label: fieldName(now.field.name) }
        : look;
    });
    const key = (row: number, column: number) => partKey(shown.rows[row]!.mark[column]!);
    const looksOf = (grid: Grid) =>
      grid.map((cells) => {
        const all = cells.flatMap((row) => (row === undefined ? [] : shown.rows[row]!.look));
        return all.includes('picked') ? 'picked' : (all[0] ?? 'plain');
      });
    if (plan.kind === 'cross') {
      const base = { is: 'cross' as const, title, settings, path, loose };
      const isHeat = drawing.id === 'heat-table';
      if (!asked.answer) return { ...base, asked, looks: [], isHeat, rowLooks: [] };
      const totals = beside && askedOf(this.follow({ ...asker, question: beside })).answer;
      const { answer, looks, grid } = crossed(asked.answer, columns, totals, key);
      this.grids.set(id, { grid, about: [0] });
      const rowLooks = looksOf(grid).map((look) => ({ aside: look === 'faded' }));
      return { ...base, asked: { answer }, looks, isHeat, rowLooks };
    }
    const base = { is: 'chart' as const, title, path, loose };
    if (!asked.answer) return { ...base, asked, picked: new Set() };
    const money = this.getMoney();
    const totals = beside && askedOf(this.follow({ ...asker, question: beside })).answer;
    const charted = chartOf(asked.answer, {
      ...{ kind: drawing.kind, columns, base: drawing.settings, own, key, ends },
      ...(money && { money }),
      ...(totals && { totals }),
      colors: this.colorsOf,
    });
    this.grids.set(id, charted);
    const looks = looksOf(charted.grid);
    const picked = new Set(looks.flatMap((look, i) => (look === 'picked' ? i : [])));
    return { ...base, asked, charted, picked };
  }

  /**
   * A shop has one color in all charts, also when a filter takes others away. Two in one chart never share theirs: once all
   * are taken, the chart code goes on with lighter and darker ones by itself.
   */
  private colorsOf = (field: MetricField, names: string[]): (string | undefined)[] => {
    const all = this.colors.get(fieldKey(field)) ?? [];
    this.colors.set(fieldKey(field), all);
    for (const name of names) if (!all.includes(name)) all.push(name);
    const used = new Set<number>();
    return names.map((name) => {
      if (used.size === COLORS) return undefined;
      let color = all.indexOf(name) % COLORS;
      while (used.has(color)) color = (color + 1) % COLORS;
      used.add(color);
      return `chart-${color + 1}`;
    });
  };

  /** A metric that a field can divide, so that a filter offers what the page has numbers for. */
  private metricFor(field: MetricField, page: Page): MetricQuestion['metrics'][number] {
    const reaches = (metric: MetricQuestion['metrics'][number]) =>
      page.reaches({ id: '', question: { metrics: [metric] } }, field);
    const all = [
      ...page.widgets.flatMap(({ question }) => question.metrics[0] ?? []),
      ...this.names.metrics.map(({ name }) => name),
    ];
    // Which values there are is the same for all of them, and a saved file answers best for one that adds up.
    // But one that counts only the late orders does not have the shops that were always on time.
    const whole = all.filter((one) => typeof one === 'string' && !this.madeOf(one).narrows);
    const best = whole.filter((one) => typeof one === 'string' && this.madeOf(one).addsUp);
    const [, table = ''] = /^(.*)\[/.exec(field) ?? [];
    return (
      best.find(reaches) ??
      whole.find(reaches) ?? {
        name: LAST,
        is: isCalendar(field) ? `COUNT(${this.last?.field})` : `COUNT(${table})`,
      }
    );
  }

  /** What a filter has to know to be drawn. One to type in, and one for dates, ask nothing. */
  private questionOf(
    { by: { field, each }, as, where, question }: Plan & { is: 'filter' },
    page: Page,
  ): MetricQuestion | undefined {
    if (question || as === 'search box' || as === 'date range' || isScenario(field))
      return question;
    if (as === 'slider') return endsQuestion(field, where);
    return choicesQuestion(field, this.metricFor(field, page), { each, where });
  }

  private drawFilter(plan: Plan & { is: 'filter' }): Drawn {
    const { by, as, name } = plan;
    const { field } = by;
    const key = Numbers.keyOf(by, as);
    const held = this.heldBy(plan);
    const base = { is: 'filter' as const, name, field, loose: [] };
    if (as === 'search box')
      return { ...base, as, asked: {}, typed: held?.is === 'letters' ? held.typed : '' };
    if (as === 'date range') {
      const day = this.dayOf(field);
      if (!day) return { is: 'nothing', says: 'There are no dates here.' };
      const pick = held?.is === 'dates' ? held.pick : null;
      const presets = isCalendar(field) ? PRESETS : PRESETS.filter((one) => 'last' in one);
      const dates = pick && this.datesOf(field, pick);
      return { ...base, as, asked: {}, pick, day, dates, weekStart: this.weekStart, presets };
    }
    if (isScenario(field)) {
      const names = [BASE, ...this.whatIf.scenarios.map((one) => one.name)];
      if (this.moved.size) names.push(YOURS);
      const rows = names.map((name) => [name]);
      const columns: MetricColumn[] = [{ field: { name: SCENARIO } }];
      const own = this.moved.size ? YOURS : BASE;
      const now = held?.is === 'values' && held.values.length ? held.values[0] : this.picked;
      const asked = { answer: { columns, rows, more: 0, notes: [] } };
      return { ...base, as: as as FilterAs, asked, picked: [now ?? own], one: true };
    }
    const question = this.questionOf(plan, this.asked!)!;
    // A filter goes on offering everything after a click on one of its own values.
    const now = this.reading.clicks.now.flatMap((one) => {
      const marks = one.marks.filter((mark) => !isOnly(mark, field));
      return marks.length ? { ...one, marks } : [];
    });
    const clicks = { ...this.reading.clicks, now };
    const shown = this.follow({ id: `filter ${key}`, question }, key, clicks);
    const asked = askedOf(shown);
    const loose = this.looseOf(shown);
    if (as === 'slider')
      return { ...base, as, asked, loose, span: held?.is === 'span' ? held.span : null };
    return { ...base, as, asked, loose, picked: held?.is === 'values' ? held.values : [] };
  }

  private drawWords(id: string, plan: Plan & { is: 'words' }): Drawn {
    const numbers = new Map<string, WordNumber>();
    const loose = new Set<string>();
    for (const one of plan.within) {
      const { inner, said, waits, problem } = one;
      if (waits) {
        numbers.set(inner, { problem: waitsText(waits) });
        continue;
      }
      if (this.standing.is === 'none') {
        numbers.set(inner, { problem: this.standing.says });
        continue;
      }
      if (problem) {
        numbers.set(inner, { problem });
        continue;
      }
      const shown = this.follow(askerOf(id, plan, one));
      numbers.set(inner, wordOf(shown, said, this.getMoney()));
      for (const name of this.looseOf(shown)) loose.add(name);
    }
    return { is: 'words', numbers, loose: [...loose] };
  }
}

const says = (words: string, title?: string): Plan & { is: 'nothing' } => ({
  is: 'nothing',
  drawn: { is: 'nothing', says: words, ...(title && { title }) },
});

/** In a widget, the names are enough: why they are missing stands once, at the top of the page. */
const waitsText = (tables: string[]): string =>
  tables.length > 1
    ? `Waits for the tables ${listed(tables)}.`
    : `Waits for the table ${tables[0]}.`;
const waiting = (tables: string[], title?: string): Plan => {
  const waits = [...new Set(tables)];
  const drawn = { is: 'nothing' as const, says: waitsText(waits), waits: true };
  return { is: 'nothing', drawn: { ...drawn, ...(title && { title }) }, waits };
};
const waitsIn = (plan: Plan): string[] =>
  plan.is === 'nothing'
    ? (plan.waits ?? [])
    : plan.is === 'words'
      ? plan.within.flatMap(({ waits }) => waits ?? [])
      : [];
/** Shops, Orders and Stock. */
const listed = (all: string[]): string =>
  [...(all.length > 1 ? [all.slice(0, -1).join(', ')] : []), all.at(-1)!].join(' and ');
/** The table of a field, in lower case. */
const tableOf = (field: MetricField): string =>
  field.slice(0, field.lastIndexOf('[')).toLowerCase();

type Asks = Pick<PageMetrics, 'ask' | 'describe' | 'behind' | 'seek'>;
type Metric = MetricQuestion['metrics'][number];

/** The field that a filter narrows. A date range narrows days, whatever part of the calendar it is written with. */
const filterField = ({ field }: SentenceGroup, held: Held): MetricField =>
  held.is === 'dates' && isCalendar(field) ? 'Calendar[Date]' : field;
/** This month, or the one before: what only the calendar of the model knows. */
const periodOf = (pick: DatePick): string | undefined =>
  'this' in pick ? `this ${pick.this}` : 'before' in pick ? `before ${pick.before}` : undefined;

const levelOfGroup = ({ field, each }: { field: MetricField; each?: MetricUnit }): Level => ({
  field,
  ...(each && { each }),
});
const nameOfMark = (mark: Mark): string =>
  mark.map((part) => fieldName(part.level.field)).join(', ');
const nameIn = (group: NonNullable<MetricQuestion['by']>[number]): MetricField =>
  typeof group === 'string' ? group : group.field;
/** Whether a mark is about this field and no other. */
const isOnly = (mark: Mark, field: MetricField): boolean =>
  mark.length > 0 && mark.every((part) => fieldKey(part.level.field) === fieldKey(field));
const depth = (part: Part): number => (part.under ? 1 + depth(part.under) : 0);

/** The browser draws, and hears what was pressed meanwhile, before the work goes on. */
const channel = new MessageChannel();
let next: (() => void)[] = [];
channel.port1.onmessage = () => {
  const now = next;
  next = [];
  for (const one of now) one();
};
function giveWay(work: () => void): void {
  requestAnimationFrame(() => {
    next.push(work);
    channel.port2.postMessage(null);
  });
}

const asksIn = ({ asked, each }: Charted): ChartAsked[] => each?.map((one) => one.asked) ?? [asked];

/** The points of a trend. A period that is not over would look like a fall, so the line ends before it. */
function trendOf(rows: Answered['rows'], ends: Ends = {}): ChartValue[] {
  const [until] = Object.values(ends).sort();
  return rows.flatMap(({ values }) => {
    const [when, value = null] = [values[0], values.at(-1)];
    const isPeriod = typeof when === 'object' && when !== null && 'to' in when;
    if (until && isPeriod && when.to > until) return [];
    if (value === null || typeof value === 'number') return value;
    return { error: isError(value) ? value.error : 'no number' };
  });
}

const askedOf = ({ problem, columns, rows, total, more, notes }: Answered): Asked =>
  problem
    ? { problem }
    : { answer: { columns, rows: rows.map(({ values }) => values), total, more, notes } };

const askerOf = (
  id: string,
  { of = id, leaves }: { of?: string; leaves?: string[] },
  { said: { question } }: Within,
): Asker => ({ id: of, leaves, question });

function wordOf(
  { problem, columns, rows }: Answered,
  { texts, names, format: own }: SaidInWords,
  money: string | undefined,
): WordNumber {
  if (problem) return { problem: problem.message };
  if (names !== undefined) {
    // What has no number is neither the highest nor the lowest.
    const has = rows.filter(({ values }) => values[1] !== null && !isError(values[1]!));
    if (!has.length) return { problem: 'There is nothing to name here.', isBlank: true };
    const all = has.slice(0, names).map(({ values }) => nameText(values[0]!));
    // One more that is just as high, or many more: naming only some of them would be wrong.
    const isEven = has.length > names && has[names]!.values[1] === has[names - 1]!.values[1];
    const isAlone = has.length === 1;
    return { text: listed(isEven ? [...all, 'others'] : all), ...(isAlone && { isAlone }) };
  }
  const value = rows[0]?.values[0] ?? null;
  if (isError(value)) return { problem: ERRORS[value.error] };
  if (value === null) return { problem: 'There is nothing to count here.', isBlank: true };
  if (texts) return { text: texts[Number(value) - 1] ?? '', isPlain: true };
  if (typeof value !== 'number') return { text: dayText(String(value)) };
  const column = columns[0] as Extract<MetricColumn, { metric: unknown }>;
  const format = column.metric.format ?? own;
  return {
    text: shortText(value, format, { ...(money && { money }) }),
    full: numberText(value, format, { ...(money && { money }) }),
  };
}

function dataOf(
  own: Omit<Asker, 'question'>,
  kind: 'number' | 'table',
  view: SentenceView,
  drawing: SentenceDrawing,
  settings: Settings,
): Plan {
  if (kind === 'table')
    return { is: 'data', kind, asker: { ...own, question: drawing.question }, drawing, settings };
  const { metrics, where } = drawing.question;
  const roles = drawing.columns.slice(-metrics.length);
  const at = (role: string) => roles.findIndex((one) => one.role === role);
  const [value, target, change] = [at('value'), at('target'), at('change')];
  const other = metrics[target];
  const against: Against | undefined =
    other === undefined
      ? undefined
      : {
          metric: typeof other === 'string' ? other : other.is,
          label: roles[target]!.label.charAt(0).toLowerCase() + roles[target]!.label.slice(1),
        };
  const shows = 'show' in view.sentence ? view.sentence.show.metrics : [];
  const moved: Moved | undefined =
    change < 0
      ? undefined
      : { ...roles[change]!, than: thanOf(shows[change]?.how, roles[change]!.label) };
  const main = metrics[Math.max(0, value)]!;
  const { by } = drawing.question;
  const beside: MetricQuestion | undefined = by?.length
    ? { metrics: [main], by, ...(where && { where }), every_period: true }
    : undefined;
  const question = numberQuestion(main, {
    against,
    moved: metrics[change],
    where,
  });
  return {
    ...{ is: 'data', kind, asker: { ...own, question }, drawing, against, moved, settings },
    ...(beside && { beside }),
  };
}

function chartPlan(
  asker: Omit<Asker, 'question'>,
  drawing: SentenceDrawing,
  own: Settings,
  { isCross, ends }: { isCross: boolean; ends?: Ends },
): Plan {
  const { total, order: _order, ...question } = drawing.question;
  const settings = { ...drawing.settings, ...own };
  const base = { is: 'data' as const, drawing, settings, own, ...(ends && { ends }) };
  if (!isCross) {
    // The last bar of a waterfall is its total, which the engine works out like any other number. The line of a Pareto
    // ends there.
    const needsTotal = drawing.kind === 'waterfall' || settings.running === 'share';
    const asked = { limit: POINTS, ...drawing.question, total: needsTotal };
    const plan = { ...base, kind: 'chart' as const, asker: { ...asker, question: asked } };
    const each = drawing.columns.findIndex(({ role }) => role === 'each');
    if (each < 0) return plan;
    // Every small chart has its own total.
    const { top, ...others } = question;
    const by = question.by![each]!;
    const isOfEach = top && fieldKey(top.field) === fieldKey(nameIn(by));
    const small = { ...asked, total: false };
    return {
      ...{ ...plan, asker: { ...asker, question: small } },
      ...(needsTotal && { beside: { ...others, by: [by], ...(isOfEach && { top }) } }),
    };
  }
  const [rows, columns] = question.by ?? [];
  const isOfRows = question.top && fieldKey(question.top.field) === fieldKey(nameIn(rows!));
  const { top, ...others } = question;
  const beside: MetricQuestion = { ...others, by: [columns!], ...(top && !isOfRows && { top }) };
  return {
    ...{ ...base, kind: 'cross' },
    asker: { ...asker, question: { limit: POINTS, ...drawing.question, total: false } },
    ...(total && { beside }),
  };
}

/** The last day of the data. A target can go on for months, so the table with the most days says it. */
function lastDay(
  metrics: Pick<PageMetrics, 'ask'>,
  fields: MetricField[],
): { field: MetricField; day: MetricDay } | undefined {
  let most = 0;
  let last: { field: MetricField; day: MetricDay } | undefined;
  for (const field of fields) {
    // Only among several does it matter which has the most days, and in a large table that takes a while to count.
    const days = { name: 'shown_days', is: `COUNTUNIQUE(${field})` };
    const [row = []] = metrics.ask({
      metrics: [{ name: LAST, is: `MAX(${field})` }, ...(fields.length > 1 ? [days] : [])],
    }).rows;
    const [day, count = 1] = row;
    if (typeof count !== 'number' || typeof day !== 'string' || count <= most) continue;
    most = count;
    last = { field, day: day.slice(0, 10) };
  }
  return last;
}
