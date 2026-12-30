// A made-up company with sales, targets and stock, in the real metrics engine.
import { readFileSync } from 'node:fs';
import {
  createMetrics,
  type MetricTable,
  type MetricValue,
  type PageMetrics,
} from '@canvas/design/metrics';
import type { Ties } from '../src/index.ts';

const WASM = '../../target/metrics/wasm32-unknown-unknown/page/canvas_metrics_wasm.wasm';

export const MODEL = `
table Sales from sales date:Date
link Sales[Shop] -> Shops[Shop]
link Targets[Shop] -> Shops[Shop]
revenue = SUM(Sales[Revenue])
orders = SUM(Sales[Orders])
average_order = revenue / orders
target = SUM(Targets[Target])
gap = revenue - target
last_year = revenue AT LAST YEAR
part = revenue SHARE OF TOTAL
visits = SUM(Visits[Count])
`;

export const TIES: Ties = {
  levels: [
    ['Shops[Region]', 'Shops[Shop]'],
    ['Sales[Kind]', 'Sales[Product]'],
  ],
  links: [
    ['Sales[Shop]', 'Shops[Shop]'],
    ['Targets[Shop]', 'Shops[Shop]'],
  ],
  dates: ['Sales[Date]', 'Targets[Month]'],
};

export type Sale = {
  Date: string;
  Shop: string | null;
  Region: string | null;
  Kind: string;
  Product: string;
  Revenue: number;
  Orders: number;
};

/** The same numbers for the same seed. */
export function dice(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    let x = Math.imul(state ^ (state >>> 12), 0x297a2d39);
    x ^= x >>> 15;
    return (x >>> 0) % below;
  };
}

const REGIONS: Record<string, string> = Object.fromEntries(
  // Ten in the north, which is too many to show in the place of one bar.
  Array.from({ length: 16 }, (_, i) => [
    `Shop ${i + 1}`,
    i < 10 ? 'North' : i < 14 ? 'South' : 'West',
  ]),
);
const KINDS: Record<string, string> = {
  Vase: 'Home',
  Lamp: 'Home',
  Rope: 'Boat',
  Sail: 'Boat',
  Buoy: 'Boat',
};
const day = (n: number) => new Date(Date.UTC(2025, 0, 1 + n)).toISOString().slice(0, 10);

function sales(): Sale[] {
  const next = dice(7);
  return Array.from({ length: 1500 }, () => {
    // Shop 99 is in no list of shops, and some sales have no shop.
    const at = next(18);
    const Shop = at === 17 ? null : at === 16 ? 'Shop 99' : `Shop ${at + 1}`;
    const Product = Object.keys(KINDS)[next(5)]!;
    return {
      Date: day(next(700)),
      Shop,
      Region: (Shop && REGIONS[Shop]) ?? null,
      Kind: KINDS[Product]!,
      Product,
      Revenue: next(9000) + 1,
      Orders: next(9) + 1,
    };
  });
}

export const SALES = sales();

const table = <Row extends object>(
  name: string,
  rows: Row[],
  kinds: Partial<Record<keyof Row & string, MetricTable['columns'][number]['kind']>>,
): MetricTable => ({
  name,
  columns: Object.entries(kinds).map(([column, kind]) => ({
    name: column,
    kind: kind as 'text',
    values: rows.map((row) => row[column as keyof Row] as string),
  })),
});

export async function shopMetrics(): Promise<PageMetrics> {
  let bytes;
  try {
    bytes = readFileSync(new URL(WASM, import.meta.url));
  } catch {
    throw new Error('Build the metrics engine first: pnpm -C clicks engine');
  }
  const metrics = await createMetrics(await WebAssembly.compile(bytes));
  metrics.model(MODEL);
  metrics.table(
    table('Sales', SALES, {
      Date: 'date',
      Shop: 'text',
      Kind: 'text',
      Product: 'text',
      Revenue: 'number',
      Orders: 'number',
    }),
  );
  const shops = Object.entries(REGIONS).map(([Shop, Region]) => ({ Shop, Region }));
  metrics.table(table('Shops', shops, { Shop: 'text', Region: 'text' }));
  const targets = shops.flatMap(({ Shop }) =>
    ['2026-01-01', '2026-02-01', '2026-06-01'].map((Month) => ({ Month, Shop, Target: 1000 })),
  );
  metrics.table(table('Targets', targets, { Month: 'date', Shop: 'text', Target: 'number' }));
  metrics.table(table('Visits', [{ Count: 12 }], { Count: 'number' }));
  return metrics;
}

export const nameOf = (value: MetricValue): string =>
  value !== null && typeof value === 'object' && 'name' in value ? value.name : String(value);
