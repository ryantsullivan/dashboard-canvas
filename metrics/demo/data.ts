// The made-up shops of the widgets, with a few more tables, so that every word of the language has something to do.
import type { MetricTable } from '@canvas/design/metrics';
import { DAY, MODEL as SHOPS, tables as shops } from '../../widgets/demo/data.ts';

export { DAY };

export const MODEL = `${SHOPS.trim()}
table Orders from orders.csv date:Day
table Stock from stock.csv date:Counted
table Trips from trips.csv date:Out
link Orders[Shop] -> Shops[Shop]
link Stock[Shop] -> Shops[Shop]
season "Holiday" 2025-11-20 to 2025-12-31
`;

const CUSTOMERS = 'Amira Ben Chloe Dmitri Elena Farid Grace Hugo Ines Jonas Kaya Liam'.split(' ');

export function tables(): MetricTable[] {
  const all = shops();
  const names = all[0]!.columns[0]!.values as string[];
  const [day, shop, customer, amount, units, price, returned]: [
    string[],
    string[],
    string[],
    number[],
    number[],
    number[],
    boolean[],
  ] = [[], [], [], [], [], [], []];
  const [counted, whose, left]: [string[], string[], number[]] = [[], [], []];
  let seed = 3;
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let t = Date.UTC(2025, 0, 1); t <= Date.parse(`${DAY}T00:00:00Z`); t += 864e5) {
    const at = new Date(t).toISOString().slice(0, 10);
    for (let i = 0; i < 4; i += 1) {
      const [count, each] = [1 + Math.floor(chance() * 9), 5 + Math.round(chance() * 9000) / 100];
      day.push(at);
      shop.push(names[Math.floor(chance() * names.length)]!);
      customer.push(CUSTOMERS[Math.floor(chance() * CUSTOMERS.length)]!);
      units.push(count);
      price.push(each);
      amount.push(Math.round(count * each * 100) / 100);
      returned.push(chance() < 0.08);
    }
    if (!at.endsWith('-01') && at !== DAY) continue;
    for (const name of names) {
      counted.push(at);
      whose.push(name);
      left.push(Math.floor(chance() * 400));
    }
  }
  return [
    ...all,
    {
      name: 'Orders',
      columns: [
        { name: 'Day', kind: 'date', values: day },
        { name: 'Shop', kind: 'text', values: shop },
        { name: 'Customer', kind: 'text', values: customer },
        { name: 'Units', kind: 'number', values: units },
        { name: 'Price', kind: 'decimal', values: price },
        { name: 'Amount', kind: 'decimal', values: amount },
        { name: 'Returned', kind: 'bool', values: returned },
      ],
    },
    {
      name: 'Stock',
      columns: [
        { name: 'Counted', kind: 'date', values: counted },
        { name: 'Shop', kind: 'text', values: whose },
        { name: 'Units', kind: 'number', values: left },
      ],
    },
    {
      name: 'Trips',
      columns: [
        {
          name: 'Out',
          kind: 'date',
          values: ['2026-05-04', '2026-05-11', '2026-05-29', '2026-06-01'],
        },
        {
          name: 'Back',
          kind: 'date',
          values: ['2026-05-06', '2026-05-12', '2026-06-08', '2026-06-04'],
        },
        { name: 'Leaves', kind: 'text', values: ['07:45', '08:10', '17:30', '06:05'] },
        { name: 'Arrives', kind: 'text', values: ['09:15', '09:00', '19:00', '08:35'] },
      ],
    },
  ];
}
