// Made-up shops as the engine would answer for them, and a dashboard on them. The live tests use both too.
import type { MetricTable } from '@canvas/design/metrics';
import { MODEL, tables } from '../../widgets/demo/data.ts';
import type { Data } from '../src/numbers.ts';

export const shops = (more: MetricTable[] = []): Data => ({
  model: {
    lines: [],
    suggestions: [],
    dates: [],
    metrics: MODEL,
    levels: [['Shops[Region]', 'Shops[Shop]']],
    links: [
      { from: ['Sales[Shop]'], to: ['Shops[Shop]'] },
      { from: ['Targets[Shop]'], to: ['Shops[Shop]'] },
    ],
    problems: [],
  },
  tables: [...tables(), ...more],
});

/** A file that the made-up project has too, to be added on the page. */
export function visitors(): MetricTable {
  const { columns } = tables().find(({ name }) => name === 'Sales')!;
  const of = (name: string) => columns.find((one) => one.name === name)!;
  const orders = of('Orders').values as number[];
  const seen = {
    name: 'Visitors',
    kind: 'number',
    values: orders.map((n, at) => n * 9 + (at % 7)),
  };
  return { name: 'Visitors', columns: [of('Date'), of('Shop'), seen as (typeof columns)[number]] };
}

type Fields = Record<string, unknown>;
const at = (x: number, y: number, w: number, h: number) => ({ place: { x, y, w, h } });
const on = (page: string, widgets: Record<string, Fields>) =>
  Object.entries(widgets).map(([id, fields]): [string, Fields] => [id, { page, ...fields }]);

export const PAGES: Record<string, Fields> = {
  overview: { title: 'Overview', order: 1 },
  shops: { title: 'Shop by shop', order: 2 },
};

export const WIDGETS: Record<string, Fields> = Object.fromEntries([
  ...on('overview', {
    dates: {
      ...at(0, 0, 16, 4),
      type: 'filter',
      sentence: 'Filter by Date as a date range',
      start: { this: 'year' },
    },
    region: { ...at(16, 0, 20, 4), type: 'filter', sentence: 'Filter by Region as buttons' },
    shop: { ...at(36, 0, 12, 4), type: 'filter', sentence: 'Filter by Shop as a menu' },
    headline: {
      ...at(0, 4, 48, 4),
      type: 'words',
      words: 'The shops sold {revenue}, with a margin of {margin}.',
    },
    revenue: {
      ...at(0, 8, 12, 8),
      type: 'data',
      sentence: 'Show Revenue and Revenue (growth from last year) as a big number',
    },
    profit: {
      ...at(12, 8, 12, 8),
      type: 'data',
      sentence: 'Show Profit and Profit (growth from last year) as a big number',
    },
    target: {
      ...at(24, 8, 12, 8),
      type: 'data',
      sentence: 'Show Revenue and Target as a big number',
    },
    orders: {
      ...at(36, 8, 12, 8),
      type: 'data',
      sentence: 'Show Average order as a big number',
    },
    regions: {
      ...at(0, 16, 28, 18),
      type: 'data',
      title: 'Regions',
      sentence:
        'Show Revenue (largest first), Margin and On last year by Region as a table, with a total',
      'chart.cells.Revenue': 'bar',
      'chart.shade.rules': ['Margin below 0.34 danger', 'Margin above 0.36 success'],
    },
    months: {
      ...at(28, 16, 20, 18),
      type: 'data',
      title: 'Months',
      sentence: 'Show Revenue and Against target by Month (latest first) as a table',
      'chart.cells.Against target': 'bar',
      'chart.shade.rules': ['Against target below 0 danger'],
    },
  }),
  ...on('shops', {
    'size-of-shops': {
      ...at(0, 0, 48, 34),
      type: 'data',
      title: 'Shop by shop',
      sentence:
        'Show Revenue (largest first), Cost, Profit, Margin and Orders by Region and Shop as a table, with a total',
      'chart.cells.Margin': 'color',
    },
  }),
]);

/** The first page as people see it to try: each number once, and only those that somebody acts on. */
export const TRY_WIDGETS: Record<string, Fields> = {
  ...Object.fromEntries(
    Object.entries(WIDGETS).filter(([id]) => !['headline', 'target', 'orders'].includes(id)),
  ),
  ...Object.fromEntries(
    on('overview', {
      revenue: {
        ...at(0, 4, 24, 8),
        type: 'data',
        sentence: 'Show Revenue, Target and Revenue (growth from last year) as a big number',
      },
      profit: { ...WIDGETS.profit, ...at(24, 4, 24, 8) },
      regions: { ...WIDGETS.regions, ...at(0, 12, 28, 18) },
      months: { ...WIDGETS.months, ...at(28, 12, 20, 18) },
    }),
  ),
};

/** A page about one shop. The two above stay as every test knows them. */
export const ONE_PAGES: Record<string, Fields> = {
  shop: { title: 'One shop', order: 3, about: 'Shops[Shop]' },
};
export const ONE_WIDGETS: Record<string, Fields> = Object.fromEntries(
  on('shop', {
    'shop-dates': {
      ...at(0, 0, 16, 4),
      type: 'filter',
      sentence: 'Filter by Date as a date range',
    },
    'shop-revenue': { ...at(0, 4, 16, 8), type: 'data', sentence: 'Show Revenue as a big number' },
    'shop-margin': { ...at(16, 4, 16, 8), type: 'data', sentence: 'Show Margin as a big number' },
    'all-shops': {
      ...at(32, 4, 16, 8),
      ...{ type: 'data', title: 'All shops', sentence: 'Show Revenue as a big number' },
      ignores: ['Shops[Shop]'],
    },
    'shop-months': {
      ...at(0, 12, 48, 20),
      ...{ type: 'data', title: 'Month by month' },
      sentence:
        'Show Revenue, Against target and Orders by Month (latest first) as a table, with a total',
      'chart.cells.Revenue': 'bar',
    },
  }),
);

/** Two pages of charts: one as somebody would have it, and one with a chart of each kind. */
export const CHART_PAGES: Record<string, Fields> = {
  charts: { title: 'Charts', order: 0 },
  kinds: { title: 'Every chart', order: 4 },
};
const chart = (place: { place: object }, title: string, sentence: string, more: Fields = {}) => ({
  ...{ ...place, type: 'data', sentence, ...more },
  ...(title && { title }),
});
export const CHART_WIDGETS: Record<string, Fields> = Object.fromEntries([
  ...on('charts', {
    'chart-dates': {
      ...at(0, 0, 16, 4),
      type: 'filter',
      sentence: 'Filter by Date as a date range',
    },
    'chart-region': {
      ...at(16, 0, 20, 4),
      type: 'filter',
      sentence: 'Filter by Region as buttons',
    },
    'chart-revenue': chart(
      at(0, 4, 12, 10),
      '',
      'Show Revenue and Revenue (growth from last year) by Month as a big number',
    ),
    'chart-margin': chart(at(0, 14, 12, 10), '', 'Show Margin by Month as a big number'),
    'chart-months': chart(at(12, 4, 36, 20), 'Revenue by month', 'Show Revenue by Month as lines', {
      'chart.marks.best': 'callout highest',
      'chart.marks.usual': 'line average',
    }),
    'chart-regions': chart(
      at(0, 24, 24, 20),
      'Regions, month by month',
      'Show Revenue by Month and Region as stacked columns',
    ),
    'chart-target': chart(
      at(24, 24, 24, 20),
      'Shops against their targets',
      'Show Revenue (largest first) and Target by Shop as bars with a target',
    ),
    'chart-steps': chart(
      at(0, 44, 24, 20),
      'Where the profit comes from',
      'Show Profit (largest first) by Shop as a waterfall',
    ),
    'chart-heat': chart(
      at(24, 44, 24, 20),
      'Shops by quarter',
      'Show Revenue by Shop and Quarter as a heat table, with a total',
    ),
  }),
  ...on('kinds', {
    'kind-columns': chart(at(0, 0, 16, 16), 'Columns', 'Show Revenue by Region as columns'),
    'kind-bars': chart(
      at(16, 0, 16, 16),
      'Top five with the rest',
      'Show Revenue by Shop (top 5 and the rest) as bars',
    ),
    'kind-area': chart(at(32, 0, 16, 16), 'Area', 'Show Revenue by Month as an area'),
    'kind-share': chart(
      at(0, 16, 16, 16),
      'Columns to 100%',
      'Show Revenue by Quarter and Region as columns to 100%',
    ),
    'kind-stacked-area': chart(
      at(16, 16, 16, 16),
      'Stacked area',
      'Show Revenue by Month and Region as a stacked area',
    ),
    'kind-area-share': chart(
      at(32, 16, 16, 16),
      'Area to 100%',
      'Show Revenue by Month and Region as an area to 100%',
    ),
    'kind-combo': chart(
      at(0, 32, 16, 16),
      'Columns and a line',
      'Show Revenue and Margin by Month as columns and a line',
    ),
    'kind-pie': chart(at(16, 32, 16, 16), 'Pie', 'Show Revenue by Region as a pie'),
    'kind-doughnut': chart(
      at(32, 32, 16, 16),
      'Doughnut',
      'Show Orders by Region as a doughnut, with a total',
      { 'chart.pie.middle': 'total' },
    ),
    'kind-scatter': chart(
      at(0, 48, 16, 16),
      'Scatter',
      'Show Orders and Margin by Shop and Region as a scatter',
    ),
    'kind-bubbles': chart(
      at(16, 48, 16, 16),
      'Bubbles',
      'Show Orders, Margin and Revenue by Shop as bubbles',
    ),
    'kind-slope': chart(
      at(32, 48, 16, 16),
      'Before and after',
      'Show Margin by Year and Region as before and after',
    ),
    'kind-funnel': chart(
      at(0, 64, 16, 16),
      'Funnel',
      'Show Orders (largest first) by Shop as a funnel',
    ),
    'kind-stacked-bars': chart(
      at(16, 64, 16, 16),
      'Stacked bars',
      'Show Revenue (largest first) by Shop and Year as stacked bars',
    ),
    'kind-lines': chart(
      at(32, 64, 16, 16),
      'Lines with their names',
      'Show Revenue by Month and Region as lines',
      { 'chart.legend.place': 'ends' },
    ),
    'kind-dots': chart(at(0, 96, 16, 16), 'Dots', 'Show Revenue by Region and Year as dots'),
    'kind-back': chart(
      at(16, 96, 16, 16),
      'Bars back to back',
      'Show Revenue and Cost by Shop as bars back to back',
    ),
    'kind-pareto': chart(at(32, 96, 16, 16), 'Pareto', 'Show Revenue by Shop as a Pareto'),
    'kind-ranges': chart(
      at(0, 112, 16, 16),
      'Range bars',
      'Show Cost and Revenue by Shop as range bars',
    ),
    'kind-steps': chart(at(16, 112, 16, 16), 'Steps', 'Show Average order by Quarter as steps'),
    'kind-groups': chart(
      at(32, 112, 16, 16),
      'Stacks in groups',
      'Show Revenue by Region, Shop and Year as stacks in groups',
    ),
    'kind-each': chart(
      at(0, 128, 24, 20),
      'One for each',
      'Show Revenue by Quarter as columns, one for each Region',
    ),
    'kind-each-lines': chart(
      at(24, 128, 24, 20),
      'Lines for each',
      'Show Revenue and Cost by Month as lines, one for each Shop',
    ),
    'kind-histogram': chart(
      at(0, 148, 24, 16),
      'Histogram',
      'Show {COUNT(Sales)} called "Days" by Sales[Revenue] as a histogram',
    ),
    'kind-histogram-each': chart(
      at(24, 148, 24, 16),
      'Histogram for each',
      'Show {COUNT(Sales)} called "Days" by Sales[Revenue] (in ranges of 200) as a histogram, one for each Region',
    ),
    'kind-arrows': chart(
      at(0, 164, 24, 16),
      'With arrows',
      'Show Revenue by Quarter and Region as stacked columns',
      {
        'chart.marks.growth':
          'compare at "Calendar[Quarter]" = "Q1 FY2025" to last as yearly "Growth"',
      },
    ),
    'kind-arrow-two': chart(
      at(24, 164, 24, 16),
      'From one quarter to another',
      'Show Revenue by Quarter as columns',
    ),
    'kind-scale-each': chart(
      at(0, 180, 20, 14),
      'One scale: each shop',
      'Show Revenue by Shop (top 5) as columns',
      { 'chart.value.same': 'revenue' },
    ),
    'kind-scale-year': chart(
      at(20, 180, 28, 20),
      'One scale: each quarter',
      'Show Revenue by Quarter as lines',
      { 'chart.value.same': 'revenue' },
    ),
    'kind-cross': chart(
      at(0, 80, 48, 16),
      'Cross-tab',
      'Show Revenue by Region and Quarter as a cross-tab, with a total',
    ),
  }),
]);
