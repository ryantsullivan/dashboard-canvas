#!/usr/bin/env node
// @ts-check
/**
 * Writes the files that come with the requests. All of it is made up, and the same on every computer:
 *
 *   node evals/make-files.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Numbers between 0 and 1 that are the same each time. @param {number} seed */
function chance(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** @typedef {(string | number | null)[]} Row */

/** @param {string} request @param {string} file @param {string[]} head @param {Row[]} rows */
function write(request, file, head, rows) {
  const cell = (/** @type {string | number | null} */ value) => {
    const text = value === null ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  mkdirSync(join(HERE, request, 'files'), { recursive: true });
  const lines = [head, ...rows].map((row) => row.map(cell).join(','));
  writeFileSync(join(HERE, request, 'files', file), `${lines.join('\n')}\n`);
}

/** @param {Date} date */
const text = (date) => date.toISOString().slice(0, 10);
/** @param {string} from @param {number} days */
const after = (from, days) => text(new Date(Date.parse(from) + days * 86_400_000));
/** The first days of the months from one to another. @param {string} from @param {number} count */
function months(from, count) {
  const start = new Date(from);
  return Array.from({ length: count }, (_, n) =>
    text(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + n, 1))),
  );
}
/** @param {number} value */
const cents = (value) => value.toFixed(2);
/** Higher in summer. @param {string} date @param {number} [much] */
const summer = (date, much = 0.35) =>
  1 - much * Math.cos((2 * Math.PI * (new Date(date).getUTCMonth() - 0.5)) / 12);
/** @template T @param {() => number} next @param {[T, number][]} choices @returns {T} */
function pick(next, choices) {
  let left = next() * choices.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [choice, weight] of choices) {
    left -= weight;
    if (left < 0) return choice;
  }
  return choices[choices.length - 1][0];
}

{
  const next = chance(1);
  /** @type {Record<string, [string, number, number]>} region, size, growth */
  const shops = {
    'Old Mill': ['North', 1.3, 1.12],
    Harbor: ['South', 1.0, 1.04],
    Station: ['South', 0.7, 0.86],
    Lakeside: ['North', 0.55, 1.2],
  };
  const lines = { Kayaks: 2400, Paddles: 700, Clothing: 1100 };
  /** @type {Row[]} */
  const sales = [];
  for (let day = '2025-01-05'; day <= '2026-06-28'; day = after(day, 7)) {
    for (const [shop, [, size, growth]] of Object.entries(shops)) {
      for (const [line, usual] of Object.entries(lines)) {
        const year = day >= '2026' ? growth : 1;
        const revenue = usual * size * year * summer(day) * (0.8 + 0.4 * next());
        sales.push([day, shop, line, cents(revenue), Math.max(1, Math.round(revenue / 85))]);
      }
    }
  }
  write('shops-against-target', 'sales.csv', ['Date', 'Shop', 'Line', 'Revenue', 'Orders'], sales);
  write(
    'shops-against-target',
    'targets.csv',
    ['Month', 'Shop', 'Target'],
    months('2026-01-01', 12).flatMap((month) =>
      Object.entries(shops).map(([shop, [, size]]) => [
        month,
        shop,
        Math.round((4200 * size * 4.35 * 1.05 * summer(month)) / 100) * 100,
      ]),
    ),
  );
  write(
    'shops-against-target',
    'shops.csv',
    ['Shop', 'Region'],
    Object.entries(shops).map(([shop, [region]]) => [shop, region]),
  );
}

{
  const next = chance(2);
  /** @type {Row[]} */
  const rows = [];
  for (let n = 0; n < 900; n++) {
    const opened = after('2026-01-01', Math.floor(180 * Math.sqrt(next())));
    const topic = pick(next, [
      ['Delivery is late', 30],
      ['Refund', 18],
      ['Broken on arrival', 14],
      ['Wrong size', 11],
      ['Cannot sign in', 9],
      ['Invoice', 7],
      ['Change of address', 5],
      ['Question about a product', 4],
      ['Gift card', 2],
    ]);
    const team =
      topic === 'Invoice' || topic === 'Refund'
        ? 'Billing'
        : pick(next, [
            ['Orders', 3],
            ['General', 2],
          ]);
    const slow = team === 'Billing' ? 2.2 : 1;
    const hours =
      Math.round(10 * slow * (1 + 9 * next() ** 3) * (opened > '2026-04-15' ? 1.6 : 1)) / 10;
    const closed = after(opened, Math.ceil(slow * 6 * next() ** 2));
    rows.push([
      1000 + n,
      opened,
      closed <= '2026-06-30' && next() > 0.06 ? closed : null,
      team,
      topic,
      pick(next, [
        ['Email', 5],
        ['Chat', 3],
        ['Phone', 2],
      ]),
      hours,
    ]);
  }
  rows.sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  write(
    'support-backlog',
    'tickets.csv',
    ['Ticket', 'Opened', 'Closed', 'Team', 'Topic', 'Channel', 'Hours to first answer'],
    rows,
  );
}

{
  const next = chance(3);
  /** @type {Row[]} */
  const rows = [];
  for (let week = '2026-01-05'; week <= '2026-06-22'; week = after(week, 7)) {
    for (const [device, visits, rates] of /** @type {[string, number, number[]][]} */ ([
      ['Phone', 5200, [0.52, 0.2, 0.44, 0.61]],
      ['Laptop', 3100, [0.58, 0.31, 0.63, 0.82]],
      ['Tablet', 600, [0.55, 0.26, 0.55, 0.7]],
    ])) {
      let people = visits * (0.9 + 0.2 * next());
      const steps = ['Visit', 'Product', 'Cart', 'Address', 'Payment'];
      steps.forEach((step, n) => {
        if (n > 0) people *= rates[n - 1] * (0.95 + 0.1 * next());
        rows.push([week, device, n + 1, step, Math.round(people)]);
      });
    }
  }
  write('where-buyers-leave', 'steps.csv', ['Week', 'Device', 'No', 'Step', 'People'], rows);
}

{
  const next = chance(4);
  /** @type {[string, number, number][]} */
  const departments = [
    ['Production', 410_000, 1.06],
    ['Staff', 360_000, 0.98],
    ['Marketing', 150_000, 1.21],
    ['Rent and energy', 120_000, 1.11],
    ['IT', 90_000, 0.87],
    ['Travel', 40_000, 0.62],
    ['Training', 30_000, 0.8],
  ];
  write(
    'spend-against-budget',
    'spend.csv',
    ['Month', 'Department', 'Budget', 'Actual'],
    months('2026-01-01', 6).flatMap((month) =>
      departments.map(([name, budget, over]) => [
        month,
        name,
        budget / 10,
        cents((budget / 10) * over * (0.94 + 0.12 * next())),
      ]),
    ),
  );
}

{
  const next = chance(5);
  /** @type {Row[]} */
  const rows = [];
  for (const [
    plan,
    price,
    start,
    joins,
    leaves,
  ] of /** @type {[string, number, number, number, number][]} */ ([
    ['Basic', 12, 1400, 0.07, 0.062],
    ['Team', 49, 520, 0.06, 0.028],
    ['Business', 190, 70, 0.05, 0.012],
  ])) {
    let customers = start;
    for (const month of months('2025-01-01', 18)) {
      const joined = Math.round(customers * joins * (0.8 + 0.4 * next()));
      const left = Math.round(customers * leaves * (0.8 + 0.4 * next()));
      customers += joined - left;
      rows.push([month, plan, customers, joined, left, customers * price]);
    }
  }
  write(
    'subscriptions',
    'subscriptions.csv',
    ['Month', 'Plan', 'Customers', 'Joined', 'Left', 'Monthly revenue'],
    rows,
  );
}

{
  const next = chance(6);
  const things = {
    Kayaks: ['River kayak', 'Sea kayak', 'Folding kayak', 'Double kayak', 'Junior kayak'],
    Paddles: ['Carbon paddle', 'Touring paddle', 'Junior paddle', 'Split paddle', 'Spare blade'],
    Clothing: ['Dry suit', 'Spray top', 'Neoprene boots', 'Gloves', 'Sun hat', 'Fleece'],
    Safety: ['Life vest', 'Throw line', 'Whistle', 'Helmet', 'Deck light', 'First-aid kit'],
  };
  /** @type {Row[]} */
  const stock = [];
  /** @type {Row[]} */
  const products = [];
  for (const [group, names] of Object.entries(things)) {
    for (const product of names) {
      const sold = 4 + Math.floor(40 * next() ** 2);
      products.push([product, group, sold]);
      let units = sold * (3 + 9 * next());
      for (let day = '2026-04-05'; day <= '2026-06-28'; day = after(day, 7)) {
        units -= sold * (0.7 + 0.6 * next());
        if (units < sold && next() > 0.45) units += sold * 8;
        stock.push([day, product, Math.max(0, Math.round(units))]);
      }
    }
  }
  stock.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  write('running-out-of-stock', 'stock.csv', ['Date', 'Product', 'Units'], stock);
  write('running-out-of-stock', 'products.csv', ['Product', 'Group', 'Sold a week'], products);
}

{
  const next = chance(7);
  const names =
    'Dawn paddle,Seal bay,Old lock,Reed maze,Island lunch,Moonlight,Cliff caves,Family lagoon,Estuary,Weir run,Two rivers,Lighthouse,Bird marsh,Harbour lights,Long crossing,First strokes,Winter light,Canal towpath'.split(
      ',',
    );
  write(
    'price-and-rating',
    'tours.csv',
    ['Tour', 'Kind', 'Price', 'Rating', 'Bookings'],
    names.map((name, n) => {
      const price = 25 + Math.round((130 * n) / 17 + 25 * next());
      const kind = price < 60 ? 'Short' : price < 110 ? 'Half day' : 'Full day';
      const rating = Math.min(5, 3.4 + price / 140 + 0.7 * (next() - 0.5));
      return [name, kind, price, rating.toFixed(1), Math.round(420 * next() + 60)];
    }),
  );
}

{
  const next = chance(8);
  /** @type {Row[]} */
  const rows = [];
  const slots = ['00 to 06', '06 to 09', '09 to 12', '12 to 15', '15 to 18', '18 to 24'];
  /** @type {[string, number][]} */
  const buildings = [
    ['Workshop', 1.6],
    ['Office', 1],
    ['Warehouse', 0.7],
  ];
  for (let day = '2026-05-04'; day <= '2026-06-28'; day = after(day, 1)) {
    const weekend = [0, 6].includes(new Date(day).getUTCDay());
    for (const [building, size] of buildings) {
      slots.forEach((slot, n) => {
        const busy = weekend ? [8, 6, 8, 8, 7, 9][n] : [9, 22, 48, 51, 37, 14][n];
        // The workshop is not switched off at night.
        const night = building === 'Workshop' && (n === 0 || n === 5) ? 22 : 0;
        rows.push([day, building, slot, cents((busy + night) * size * (0.85 + 0.3 * next()))]);
      });
    }
  }
  write('energy-by-hour', 'meter.csv', ['Date', 'Building', 'Hours', 'kWh'], rows);
}

{
  const next = chance(9);
  /** @type {[string, number, string[]][]} */
  const categories = [
    ['Rent', 1450, ['Landlord']],
    ['Groceries', 620, ['Corner market', 'Green grocer', 'Bakery']],
    ['Childcare', 540, ['Sunny nursery']],
    ['Car', 260, ['Garage', 'Fuel stop']],
    ['Energy', 190, ['Power company']],
    ['Eating out', 210, ['Noodle bar', 'Pizza place', 'Cafe']],
    ['Insurance', 165, ['Insurer']],
    ['Clothes', 120, ['Shoe shop', 'Outfitters']],
    ['Phone and internet', 75, ['Phone company']],
    ['Sport', 70, ['Swimming pool', 'Climbing hall']],
    ['Gifts', 55, ['Toy shop', 'Flower shop']],
    ['Pharmacy', 40, ['Pharmacy']],
    ['Books', 30, ['Book shop']],
    ['Subscriptions', 28, ['Film service', 'Music service']],
  ];
  /** @type {Row[]} */
  const rows = [];
  for (const month of months('2026-01-01', 6)) {
    for (const [category, usual, sellers] of categories) {
      const parts = sellers.length === 1 ? 1 : 3;
      for (let n = 0; n < parts; n++) {
        const fixed = ['Rent', 'Childcare', 'Insurance'].includes(category);
        const amount = (usual / parts) * (fixed ? 1 : 0.6 + 0.8 * next());
        const day = after(month, Math.floor(28 * next()));
        rows.push([day, sellers[Math.floor(next() * sellers.length)], category, cents(amount)]);
      }
    }
  }
  rows.push(['2026-04-17', 'Garage', 'Car', '1180.00']);
  rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  write('where-the-money-went', 'spending.csv', ['Date', 'Paid to', 'Category', 'Amount'], rows);
}

{
  const next = chance(10);
  /** @type {Row[]} */
  const rows = [];
  for (let n = 0; n < 420; n++) {
    const day = after('2025-01-01', Math.floor(545 * next()));
    // December, and a flood in March 2026 that brought new people.
    const month = day.slice(5, 7);
    if (month !== '12' && !day.startsWith('2026-03') && next() < 0.45) continue;
    const how = pick(next, [
      ['Monthly', 5],
      ['Once', 4],
      ['Event', 2],
    ]);
    const amount =
      how === 'Monthly'
        ? pick(next, [
            [10, 5],
            [25, 3],
            [50, 1],
          ])
        : pick(next, [
            [20, 4],
            [50, 4],
            [100, 2],
            [500, 0.3],
          ]);
    rows.push([day, `D${String(1 + Math.floor(150 * next())).padStart(3, '0')}`, how, amount]);
  }
  rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  write('just-the-file', 'donations.csv', ['Date', 'Donor', 'How', 'Amount'], rows);
}

{
  const next = chance(11);
  /** @type {Row[]} */
  const rows = [];
  const stages = ['Applied', 'Phone call', 'Interview', 'Second interview', 'Offer', 'Hired'];
  for (let n = 0; n < 260; n++) {
    const source = pick(next, [
      ['Job board', 9],
      ['Own website', 5],
      ['Recommended', 2],
      ['Agency', 3],
    ]);
    const good = { 'Job board': 0.42, 'Own website': 0.5, Recommended: 0.72, Agency: 0.55 }[source];
    let stage = 0;
    while (stage < stages.length - 1 && next() < good) stage++;
    rows.push([
      after('2026-02-02', Math.floor(140 * next())),
      pick(next, [
        ['Warehouse assistant', 5],
        ['Shop manager', 2],
        ['Bicycle mechanic', 3],
        ['Bookkeeper', 2],
        ['Web developer', 3],
      ]),
      source,
      stages[stage],
      Math.round(4 + stage * 9 * (0.6 + 0.8 * next())),
    ]);
  }
  rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  write('hiring', 'candidates.csv', ['Applied', 'Job', 'Source', 'Reached', 'Days'], rows);
}
