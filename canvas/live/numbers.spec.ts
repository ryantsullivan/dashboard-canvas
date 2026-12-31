// The numbers of a dashboard on its real page. The engine has no data to give yet, so these tests answer for it with
// made-up shops.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { PAGES, WIDGETS, shops } from '../alone/shops';
import { nested } from './harbour';
import { eachWithAnEngine, engine } from './started';
import { themed } from './themed';

eachWithAnEngine();

const PATH = 'reports/numbers.dash';
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);
const number = (page: Page, id: string) => widget(page, id).locator('.db-big');
const button = (page: Page, id: string, name: string) =>
  widget(page, id).getByRole('button', { name, exact: true });
const strip = (page: Page) => page.locator('.db-top');
const read = (id: string) =>
  JSON.parse(readFileSync(join(engine.root, PATH, `widgets/${id}.json`), 'utf8'));
const rows = (page: Page, id: string) => widget(page, id).locator('tbody th').allTextContents();

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

async function open(
  page: Page,
  {
    widgets = WIDGETS,
    data = shops() as unknown,
  }: { widgets?: typeof WIDGETS; data?: unknown } = {},
) {
  const root = join(engine.root, PATH);
  const files = {
    dashboard: { format: 'dashboard.v0', title: 'Harbour shops' },
    ...Object.fromEntries(Object.entries(PAGES).map(([id, is]) => [`pages/${id}`, is])),
    ...Object.fromEntries(Object.entries(widgets).map(([id, is]) => [`widgets/${id}`, nested(is)])),
  };
  for (const folder of ['pages', 'widgets']) mkdirSync(join(root, folder), { recursive: true });
  for (const [name, is] of Object.entries(files))
    writeFileSync(join(root, `${name}.json`), JSON.stringify(is, null, 2));
  if (data)
    await page.route('**/api/dashboard/data?*', (route) =>
      typeof data === 'string'
        ? route.fulfill({ status: 422, contentType: 'text/plain', body: data })
        : route.fulfill({ json: data }),
    );
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(page.locator('.dc-topbar')).toContainText('Saved');
}

test('widgets show their numbers, and the page passes axe in both themes', async ({ page }) => {
  await open(page);
  await expect(number(page, 'revenue')).toHaveText('$1.66M');
  await expect(widget(page, 'revenue')).toContainText('6.4% on last year');
  await expect(widget(page, 'target')).toContainText('against target');
  await expect(widget(page, 'headline')).toHaveText(
    'The shops sold $1.66M, with a margin of 35.1%.',
  );
  await expect(widget(page, 'regions').locator('tfoot')).toContainText('$1,663,861');
  await expect(button(page, 'region', 'North')).toBeVisible();
  // A screen reader hears what people call it, and not the sentence.
  await expect(widget(page, 'region')).toHaveAttribute('aria-label', 'Region');
  for (const colorScheme of ['light', 'dark'] as const) {
    await themed(page, colorScheme);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
});

test('a filter changes all others, and what is picked is never saved', async ({ page }) => {
  await open(page);
  await button(page, 'region', 'North').click();
  await expect(number(page, 'revenue')).toHaveText('$473,111');
  await expect.poll(() => rows(page, 'regions')).toEqual(['North']);
  // The filter shows it itself, so the line at the top does not say it again.
  await expect(strip(page)).toHaveText('');
  await widget(page, 'dates').getByRole('button').click();
  await page.getByRole('dialog').getByRole('button', { name: 'All dates' }).click();
  await expect(number(page, 'revenue')).toHaveText('$2.80M');
  await page.reload();
  await expect(number(page, 'revenue')).toHaveText('$1.66M');
  expect(read('region')).toEqual(WIDGETS.region);
});

test('a click in a table filters the page, a second one opens it, and Escape goes back', async ({
  page,
}) => {
  await open(page);
  const north = button(page, 'regions', 'North');
  await expect(north).toBeVisible();
  const before = (await north.boundingBox())!;
  await north.click();
  await expect(number(page, 'revenue')).toHaveText('$473,111');
  await expect(strip(page)).toContainText('Region');
  await expect(widget(page, 'regions').locator('tfoot')).toContainText('Total of all');
  // Nothing moved, so the second click is on the same row.
  expect((await north.boundingBox())!.y).toBe(before.y);
  await north.click();
  await expect
    .poll(() => rows(page, 'regions'))
    .toEqual(['East', 'Harbour', 'Lighthouse', 'Old Mill', 'South', 'West']);
  const first = (await button(page, 'regions', 'Harbour').boundingBox())!;
  expect(Math.abs(first.y - before.y)).toBeLessThan(2);
  await button(page, 'regions', 'Harbour').click();
  await expect(number(page, 'revenue')).toHaveText('$257,624');
  await page.keyboard.press('Escape');
  await expect(number(page, 'revenue')).toHaveText('$473,111');
  await widget(page, 'regions').getByRole('button', { name: 'Close North' }).click();
  await expect.poll(() => rows(page, 'regions')).toEqual(['East', 'North', 'South', 'West']);
  await strip(page).getByRole('button').first().click();
  await expect(number(page, 'revenue')).toHaveText('$1.66M');
});

test('one widget leaves out a filter, or the clicks, and says so', async ({ page }) => {
  await open(page);
  const follows = async (id: string, name: string) => {
    await widget(page, id).locator('h2').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Follows' }).click();
    const choice = page.getByRole('menuitemcheckbox', { name, exact: true });
    await choice.waitFor();
    return choice;
  };
  await (await follows('revenue', 'Region')).click();
  await expect.poll(() => read('revenue').ignores).toEqual(['Shops[Region]']);
  await (await follows('profit', 'Clicks')).click();
  await expect.poll(() => read('profit').ignores).toEqual(['clicks']);
  await page.keyboard.press('Escape');

  await button(page, 'region', 'North').click();
  await expect(number(page, 'target')).toHaveText('$473,111');
  await expect(number(page, 'revenue')).toHaveText('$1.66M');
  await expect(
    widget(page, 'revenue').getByRole('img', { name: 'Does not follow Region.' }),
  ).toBeVisible();
  // It still follows the others.
  const profit = await number(page, 'profit').textContent();
  await button(page, 'months', 'Mar 2026').click();
  await expect(number(page, 'revenue')).not.toHaveText('$1.66M');
  await expect(number(page, 'profit')).toHaveText(profit!);

  // The same choice takes it back, and then nothing of it is left in the file.
  await (await follows('revenue', 'Region')).click();
  await expect.poll(() => read('revenue').ignores).toBeUndefined();
});

test('cells get a color by a limit, from a panel beside the page', async ({ page }) => {
  const table = {
    ...{ page: 'overview', place: WIDGETS.months!.place, type: 'data' },
    title: 'Months',
    sentence: 'Show Revenue, Target and Margin by Month (latest first) as a table',
  };
  await open(page, { widgets: { ...WIDGETS, months: table } });
  const colored = widget(page, 'months').locator('.db-limit');
  await expect(widget(page, 'months').locator('tbody tr').first()).toBeVisible();
  await widget(page, 'months').locator('tbody td').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Color by limit' }).click();
  const panel = page.getByRole('group', { name: 'Color rules' });
  // It begins with the target that is there.
  await panel.getByRole('button', { name: 'Color', exact: true }).click();
  await expect
    .poll(() => read('months').chart?.shade)
    .toEqual({ by: 'rules', rules: ['Revenue below Target danger'] });
  await expect(colored.first()).toContainText(', Below Target');
  for (const row of await widget(page, 'months').locator('tbody tr').all()) {
    const [revenue, target] = (await row.locator('td').allTextContents()).map(
      (text) => +text.replace(/,? Below.*|[$,]/g, ''),
    );
    // The data ends on 17 June, and the target is for all of it.
    const isOver = !(await row.locator('th').textContent())!.includes('Jun 2026');
    expect(await row.locator('.db-limit').count()).toBe(isOver && revenue! < target! ? 1 : 0);
  }
  await expect(widget(page, 'months').locator('.db-note')).toContainText(
    'Jun 2026 is not complete, so it has no color.',
  );
  await panel.getByRole('button', { name: 'Color', exact: true }).click();
  const second = panel.locator('.dm-condition').nth(1);
  await second.getByRole('button', { name: /^Column/ }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Margin' }).click();
  await second.getByRole('button', { name: /^Limit/ }).click();
  await page.getByRole('textbox', { name: 'Limit in percent' }).fill('35.5');
  await page.keyboard.press('Enter');
  await second.getByRole('radio', { name: 'Amber' }).check();
  await expect
    .poll(() => read('months').chart?.shade.rules)
    .toEqual(['Revenue below Target danger', 'Margin below 0.355 warning']);
  await expect(widget(page, 'months')).toContainText(', Below 35.5%');
  for (const colorScheme of ['light', 'dark'] as const) {
    await themed(page, colorScheme);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({ path: `/tmp/limit-${colorScheme}.png` });
  }
  for (let left = 2; left > 0; left--)
    await panel.getByRole('button', { name: 'Remove this color' }).first().click();
  await expect.poll(() => read('months').chart?.shade).toBeUndefined();
});

test('a period that is not over has no color, and a rate has one all the same', async ({
  page,
}) => {
  const at = (y: number) => ({ page: 'overview', place: { x: 0, y, w: 48, h: 16 } });
  const table = (y: number, sentence: string, rule: string) => ({
    ...at(y),
    type: 'data',
    title: 'T',
    sentence: `Show ${sentence} as a table`,
    'chart.shade.rules': [rule],
  });
  const all = {
    fixed: table(40, 'Revenue by Month (latest first)', 'below 300000 danger'),
    gap: table(56, 'Against target by Month (latest first)', 'below 0 danger'),
    rate: table(72, 'Margin by Month (latest first)', 'below 1 danger'),
    whole: table(88, 'Revenue and Target by Region', 'Revenue below Target danger'),
    shops: table(104, 'Revenue by Shop', 'below 9000000 danger'),
  };
  await open(page, { widgets: { ...WIDGETS, ...all } });
  const colored = async (id: string) => {
    await expect(widget(page, id).locator('tbody tr').first()).toBeVisible();
    return widget(page, id).locator('tr:has(.db-limit) th').allTextContents();
  };
  const note = (id: string) => widget(page, id).locator('.db-note');
  for (const id of ['fixed', 'gap']) {
    expect(await colored(id)).toContain('Feb 2026');
    expect(await colored(id)).not.toContain('Jun 2026');
    await expect(note(id)).toContainText('Jun 2026 is not complete');
  }
  expect(await colored('rate')).toContain('Jun 2026');
  // The targets of the year so far go on after the sales, for every region. Only one is behind whatever is still to come.
  expect(await colored('whole')).toEqual(['West']);
  await expect(note('whole')).toContainText(
    'Some numbers have no color, since their dates differ.',
  );
  expect((await colored('shops')).length).toBeGreaterThan(3);
});

test('of a filter and a click on one field, the last one counts', async ({ page }) => {
  await open(page);
  await button(page, 'regions', 'North').click();
  await expect(strip(page)).toContainText('North');
  await button(page, 'region', 'South').click();
  await expect(strip(page)).toHaveText('');
  await expect(number(page, 'revenue')).toHaveText('$430,481');
});

test('a table is sorted by its header, for the reader only', async ({ page }) => {
  await open(page);
  await expect.poll(() => rows(page, 'regions')).toEqual(['East', 'North', 'South', 'West']);
  await button(page, 'regions', 'Margin').click();
  await expect.poll(async () => (await rows(page, 'regions'))[0]).toBe('North');
  expect(read('regions').sentence).toBe(WIDGETS.regions!.sentence);
});

test('the rows behind a number are one command away', async ({ page }) => {
  await open(page);
  await widget(page, 'revenue').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Show rows' }).click();
  const details = page.getByRole('region', { name: 'Details' }).or(page.locator('.db-side'));
  await expect(details.getByRole('table').first()).toContainText('Harbour');
  // The panel says which number.
  await expect(details.getByRole('heading', { name: 'Revenue', exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test('each part of a sentence is changed by its menu, in one step that can be undone', async ({
  page,
}) => {
  await open(page);
  await widget(page, 'months').getByRole('heading').click();
  await page.getByRole('button', { name: 'Change Against target' }).click();
  await page.getByRole('menu').getByText('Margin', { exact: true }).click();
  await expect
    .poll(() => read('months').sentence)
    .toBe('Show Revenue and Margin by Month (latest first) as a table');
  await expect(widget(page, 'months').locator('thead')).toContainText('Margin');
  await page.keyboard.press('Control+z');
  await expect.poll(() => read('months').sentence).toBe(WIDGETS.months!.sentence);
});

test('a number put in from the menu shows one at once', async ({ page }) => {
  await open(page);
  await expect(number(page, 'revenue')).toBeVisible();
  const ids = () => readdirSync(join(engine.root, PATH, 'widgets'));
  const before = ids();
  await page.getByRole('button', { name: 'Insert' }).click();
  await page.getByRole('menuitem', { name: 'Number' }).click();
  await expect.poll(() => ids().length).toBe(before.length + 1);
  const id = ids()
    .find((one) => !before.includes(one))!
    .replace('.json', '');
  expect(read(id)).toMatchObject({ type: 'data', sentence: 'Show Revenue as a big number' });
  await expect(number(page, id)).toHaveText('$1.66M');
});

test('a table and a filter begin with a field of a few names, and not with a code', async ({
  page,
}) => {
  const data = shops();
  const sales = data.tables.find(({ name }) => name === 'Sales')!;
  const count = sales.columns[0]!.values.length;
  const values = Array.from({ length: count }, (_, i) => `R${i}`);
  sales.columns.unshift({ name: 'Receipt', kind: 'text', values });
  await open(page, { data });
  await expect(number(page, 'revenue')).toBeVisible();
  const ids = () => readdirSync(join(engine.root, PATH, 'widgets'));
  for (const kind of ['Table', 'Filter']) {
    const before = ids();
    await page.getByRole('button', { name: 'Insert' }).click();
    await page.getByRole('menuitem', { name: kind, exact: true }).click();
    await expect.poll(() => ids().length).toBe(before.length + 1);
    const id = ids().find((one) => !before.includes(one))!;
    expect(read(id.replace('.json', '')).sentence).toMatch(/ by Shop as a (table|menu)$/);
  }
});

test('while the data is on its way the page says so, and shows no bare sentence', async ({
  page,
}) => {
  await open(page);
  await expect(number(page, 'revenue')).toBeVisible();
  let go = () => {};
  const wait = new Promise<void>((done) => (go = done));
  await page.route('**/api/dashboard/data?*', async (route) => {
    await wait;
    await route.fallback();
  });
  await page.reload();
  await expect(strip(page)).toHaveText('Loading the data');
  await expect(widget(page, 'revenue')).toHaveText('');
  const top = (await widget(page, 'revenue').boundingBox())!.y;
  go();
  await expect(number(page, 'revenue')).toBeVisible();
  await expect(strip(page)).not.toContainText('Loading');
  expect((await widget(page, 'revenue').boundingBox())!.y).toBe(top);
});

test('data that ends too early is said, and never half shown', async ({ page }) => {
  await open(page);
  await expect(number(page, 'revenue')).toBeVisible();
  const { model, tables } = shops();
  const about = tables.map((table) => ({ ...table, bytes: 4000 }));
  const text = Buffer.from(JSON.stringify({ model, tables: about }));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(text.length);
  await page.route('**/api/dashboard/data?*', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      body: Buffer.concat([length, text, Buffer.alloc(3999)]),
    }),
  );
  await page.reload();
  await expect(strip(page)).toHaveText('The numbers could not be loaded.');
  await expect(number(page, 'revenue')).toHaveCount(0);
});

test('data that changed before the page first hears of it is loaded once more', async ({
  page,
}) => {
  await open(page);
  let asked = 0;
  // The engine tells the page that it has no model, so an answer with another stamp is an old one.
  await page.route('**/api/dashboard/data?*', (route) =>
    route.fulfill({ json: { ...shops(), stamp: asked++ ? null : 'older' } }),
  );
  await page.reload();
  await expect.poll(() => asked, { timeout: 15_000 }).toBe(2);
  await expect(number(page, 'revenue')).toBeVisible();
});

test('what cannot be worked out says so, and the others go on', async ({ page }) => {
  const at = { page: 'overview', place: { x: 0, y: 0, w: 12, h: 8 } };
  await open(page, {
    widgets: {
      wrong: { ...at, type: 'data', sentence: 'Show Turnover as a big number' },
      chart: {
        ...at,
        place: { x: 12, y: 0, w: 12, h: 8 },
        type: 'data',
        sentence: 'Show Revenue by Shop as a treemap',
      },
      right: {
        ...at,
        place: { x: 24, y: 0, w: 12, h: 8 },
        type: 'data',
        sentence: 'Show Orders as a big number',
      },
    },
  });
  await expect(widget(page, 'wrong')).toContainText('Turnover');
  await expect(widget(page, 'wrong').locator('.db-big')).toHaveCount(0);
  await expect(widget(page, 'chart')).toContainText('This version cannot show it yet.');
  await expect(number(page, 'right')).toBeVisible();
});

test('a number against its target and against last year fits its widget', async ({ page }) => {
  const at = { page: 'overview', type: 'data', place: { x: 0, y: 0, w: 15, h: 8 } };
  await open(page, {
    widgets: {
      both: {
        ...at,
        sentence: 'Show Revenue, Target and Revenue (growth from last year) as a big number',
      },
    },
  });
  await expect(widget(page, 'both').locator('.db-change')).toHaveCount(2);
  const [room, needs] = await widget(page, 'both')
    .locator('.db-number')
    .evaluate((box) => {
      const [top, last] = [box.firstElementChild!, box.lastElementChild!];
      const from = top.getBoundingClientRect().top;
      return [box.clientHeight, last.getBoundingClientRect().bottom - from];
    });
  expect(needs).toBeLessThanOrEqual(room! + 1);
});

test('without data the page says so once', async ({ page }) => {
  await open(page, { data: null });
  await expect(strip(page)).toHaveText('There is no data yet.');
  await expect(widget(page, 'revenue')).not.toContainText('There is no data yet.');
});

test('a reason from the engine is shown as it is', async ({ page }) => {
  await open(page, { data: 'The file `sales.csv` is not there.' });
  await expect(strip(page)).toHaveText('The file sales.csv is not there.');
});

test('words say how things stand, and go on being true under a filter', async ({ page }) => {
  const words =
    'Revenue is {IF(gap < 0, "behind", "ahead of")} target.\nThe least is sold in {LOWEST(Shops[Region], revenue)}.';
  await open(page, {
    widgets: {
      ...WIDGETS,
      headline: { ...WIDGETS.headline, look: 'answer', words, ignores: ['clicks'] },
      regions: {
        ...WIDGETS.regions,
        words: '{HIGHEST(Shops[Region], revenue, 2)} sold the most.',
      },
    },
  });
  const answer = widget(page, 'headline').locator('.db-answer');
  const rest = widget(page, 'headline').locator('.db-answer + p');
  const line = widget(page, 'regions').locator('.db-line');
  await expect(answer).toHaveText(/^Revenue is (behind|ahead of) target\.$/);
  const all = await rows(page, 'regions');
  await expect(rest).toHaveText(`The least is sold in ${all.at(-1)}.`);
  await expect(line).toHaveText(`${all[0]} and ${all[1]} sold the most.`);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await button(page, 'region', 'North').click();
  await expect(rest).toHaveText('The least is sold in North.');
  // The first of one is no news.
  await expect(line).toHaveText('Nothing to say for what is picked.');

  // It is changed where it stands, and goes when the widget shows something else.
  await button(page, 'region', 'North').click();
  await line.dblclick();
  const field = widget(page, 'regions').getByRole('textbox', { name: 'Words' });
  await field.fill('The best is {HIGHEST(Shops[Region], revenue)}.');
  await page.keyboard.press('Control+Enter');
  await expect(line).toHaveText(`The best is ${all[0]}.`);
});
