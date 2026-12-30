// Made-up shops with made-up numbers, the same every time. The metrics engine works out everything from them.
import type { MetricTable } from '@canvas/design/metrics';

const SHOPS: [shop: string, region: string, size: number, growth: number][] = [
  ['Harbour', 'North', 1.5, 0.12],
  ['Old Mill', 'North', 0.8, -0.06],
  ['Lighthouse', 'North', 0.5, 0.31],
  ['Market Square', 'East', 1.8, 0.04],
  ['Station', 'East', 1.1, 0.09],
  ['Canal Street', 'East', 0.7, -0.11],
  ['Orchard', 'South', 1.2, 0.16],
  ['Bridge', 'South', 0.9, 0.02],
  ['Vineyard', 'South', 0.4, 0.22],
  ['Quarry', 'West', 0.6, -0.03],
  ['Mill Lane', 'West', 1.0, 0.07],
  ['Airfield', 'West', 0.3, -0.18],
];

export const DAY = '2026-06-17';

export const MODEL = `
table Sales from sales.csv date:Date
table Shops from shops.csv
table Targets from targets.csv date:Month
link Sales[Shop] -> Shops[Shop]
link Targets[Shop] -> Shops[Shop]
calendar year:Feb week:Monday
revenue = SUM(Sales[Revenue]) "Revenue" currency good:up
cost = SUM(Sales[Cost]) "Cost" currency good:down
profit = revenue - cost "Profit" currency good:up
margin = profit / revenue "Margin" percent good:up
orders = SUM(Sales[Orders]) "Orders" number good:up
average_order = revenue / orders "Average order" currency2 good:up
target = SUM(Targets[Target]) "Target" currency
gap = revenue - target "Against target" currency good:up
growth = revenue / (revenue AT LAST YEAR) - 1 "On last year" percent good:up
`;

export function tables(): MetricTable[] {
  let seed = 7;
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const [date, shop, revenue, cost, orders] = [[], [], [], [], []] as [
    string[],
    string[],
    number[],
    number[],
    number[],
  ];
  const [month, whose, target] = [[], [], []] as [string[], string[], number[]];
  for (let t = Date.UTC(2024, 0, 1); t <= Date.parse(`${DAY}T00:00:00Z`); t += 864e5) {
    const at = new Date(t);
    const day = at.toISOString().slice(0, 10);
    const years = (t - Date.UTC(2024, 0, 1)) / 864e5 / 365;
    const season = 1 + 0.25 * Math.sin(((at.getUTCMonth() - 3) / 12) * 2 * Math.PI);
    const week = [1.3, 0.8, 0.8, 0.9, 1, 1.3, 1.6][at.getUTCDay()]!;
    for (const [name, , size, growth] of SHOPS) {
      const sold = 900 * size * season * week * (1 + growth) ** years * (0.8 + 0.4 * chance());
      date.push(day);
      shop.push(name);
      revenue.push(Math.round(sold * 100) / 100);
      cost.push(Math.round(sold * (0.62 + 0.1 * chance() - growth / 4) * 100) / 100);
      orders.push(Math.round(sold / (24 + 8 * chance())));
      if (at.getUTCDate() !== 1) continue;
      month.push(day);
      whose.push(name);
      target.push(Math.round((900 * size * season * 1.1 * 30 * 1.05 ** years) / 100) * 100);
    }
  }
  return [
    {
      name: 'Shops',
      columns: [
        { name: 'Shop', kind: 'text', values: SHOPS.map(([name]) => name) },
        { name: 'Region', kind: 'text', values: SHOPS.map(([, region]) => region) },
      ],
    },
    {
      name: 'Sales',
      columns: [
        { name: 'Date', kind: 'date', values: date },
        { name: 'Shop', kind: 'text', values: shop },
        { name: 'Revenue', kind: 'decimal', values: revenue },
        { name: 'Cost', kind: 'decimal', values: cost },
        { name: 'Orders', kind: 'number', values: orders },
      ],
    },
    {
      name: 'Targets',
      columns: [
        { name: 'Month', kind: 'date', values: month },
        { name: 'Shop', kind: 'text', values: whose },
        { name: 'Target', kind: 'decimal', values: target },
      ],
    },
  ];
}
