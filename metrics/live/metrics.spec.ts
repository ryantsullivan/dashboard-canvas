import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

const list = (page: Page) => page.getByRole('navigation', { name: 'Metrics and fields' });
const panel = (page: Page) => page.locator('.dm-metric');
const line = (page: Page) => page.getByRole('textbox', { name: 'The metric as a line' });
const now = (page: Page) => page.locator('.dm-now');
const word = (page: Page, name: string) =>
  panel(page).getByRole('button', { name: new RegExp(`^${name}(: |$)`) });
const placed = (page: Page, name: string) => page.locator(`[data-metric="${name}"] dd`);

/** Goes through a menu and its submenu with the mouse, and presses the last one. */
async function choose(page: Page, from: Locator, ...path: string[]) {
  await from.click();
  for (const [at, title] of path.entries()) {
    const one = page.locator('.dc-menu:not(.dm-panel)').nth(at).getByText(title, { exact: true });
    if (at < path.length - 1) await one.hover();
    else await one.click();
  }
}
/** Presses one in the list that is open, such as `Sales / Revenue`. */
const find = async (page: Page, what: string) => {
  const [group, title] = what.split(' / ') as [string, string?];
  const lists = page.locator('.dm-panel');
  const within = title ? lists.getByRole('group', { name: group, exact: true }) : lists;
  await within.getByRole('button', { name: title ?? group, exact: true }).click();
};
const pick = async (page: Page, from: Locator, what: string) => {
  await from.click();
  await find(page, what);
};
const make = (page: Page, what: string) =>
  pick(page, page.getByRole('button', { name: 'New metric', exact: true }), what);
/** What has a list ends with the one in it. */
const add = async (page: Page, ...path: string[]) => {
  const button = panel(page).getByRole('button', { name: 'Add', exact: true });
  const at = path.findIndex((title) => title.endsWith('…'));
  await choose(page, button, ...(at < 0 ? path : path.slice(0, at + 1)));
  if (at >= 0) await find(page, path[at + 1]!);
};
const tick = (page: Page, name: string) =>
  page.getByRole('checkbox', { name, exact: true }).click();
const shut = (page: Page) => page.keyboard.press('Escape');

const start = async (page: Page, path = '/') => {
  await page.goto(path);
  await panel(page).waitFor();
};

for (const colorScheme of ['light', 'dark'] as const)
  test(`no accessibility problems, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const clean = async () =>
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await start(page);
    await clean();
    await add(page, 'Only where…', 'Shops / Region');
    await clean();
    await tick(page, 'North');
    await shut(page);
    await add(page, 'Only where…', 'Calendar / Date');
    await clean();
    await shut(page);
    await add(page, 'Times…', 'A number');
    await clean();
  });

// Every one is made with the mouse alone. The keyboard only shuts what is open.
const BUILT: [name: string, build: (page: Page) => Promise<void>, line: string][] = [
  [
    'a sum of a field, with the look of the others',
    async (page) => {
      await make(page, 'Sales / Revenue');
    },
    'revenue_2 = SUM(Sales[Revenue]) "Revenue 2" currency',
  ],
  [
    'a rate of two metrics',
    async (page) => {
      await make(page, 'Metrics / Profit');
      await add(page, 'Divided by…', 'Metrics / Revenue');
    },
    'profit_2 = profit / revenue "Profit / revenue" percent',
  ],
  [
    'only some of the rows',
    async (page) => {
      await make(page, 'Metrics / Revenue');
      await add(page, 'Only where…', 'Shops / Region');
      await tick(page, 'North');
      await tick(page, 'East');
      await shut(page);
    },
    'revenue_2 = revenue WHERE Shops[Region] IN ("North", "East") "Revenue, North, East" currency',
  ],
  [
    'growth from the period before',
    async (page) => {
      await make(page, 'Metrics / Orders');
      await add(page, 'Compare', 'Growth from last year');
      await choose(page, word(page, 'Which earlier time'), 'The period before');
    },
    'orders_2 = (orders - orders AT PREVIOUS PERIOD) / orders AT PREVIOUS PERIOD "Growth of orders" percent',
  ],
  [
    'a window, for a shop',
    async (page) => {
      await make(page, 'Metrics / Revenue');
      await add(page, 'Over time', 'Last 28 days');
      await add(page, 'Compare', 'Only last year');
    },
    'revenue_2 = revenue OVER LAST 28 DAYS AT LAST YEAR "Revenue, last 28 days, last year" currency',
  ],
  [
    'a share of all shops',
    async (page) => {
      await make(page, 'Metrics / Revenue');
      await add(page, 'Share of…', 'All of Shops');
    },
    'revenue_2 = revenue SHARE OF ALL Shops "Share of revenue" percent',
  ],
  [
    'the most that one customer brings',
    async (page) => {
      await make(page, 'Orders / Amount');
      await add(page, 'Average per…', 'Orders / Customer');
      await choose(page, word(page, 'How to take them together'), 'Highest');
    },
    'amount = MAX(SUM(Orders[Amount]) BY Orders[Customer]) "Highest amount per customer"',
  ],
  [
    'how many shops sold more than some',
    async (page) => {
      await make(page, 'Shops / Shop');
      await add(page, 'Only where…', 'Metrics / Orders');
      await page.getByRole('textbox', { name: 'Value' }).fill('1000');
      await page.keyboard.press('Enter');
    },
    'unique_shop = COUNTUNIQUE(Shops[Shop] WHERE orders > 1000) "Unique shop, Orders > 1000"',
  ],
  [
    'a sum over fields of each row',
    async (page) => {
      await make(page, 'Orders / Price');
      await add(page, 'In each row', 'Times…', 'Orders / Units');
    },
    'price = SUM(Orders[Price] * Orders[Units]) "Price × units"',
  ],
  [
    'a percentile',
    async (page) => {
      await make(page, 'Orders / Amount');
      await choose(page, word(page, 'How to take it together'), 'Percentile');
      await word(page, 'Which percentile').click();
      await page.getByRole('button', { name: '95', exact: true }).click();
    },
    'amount = PERCENTILE(Orders[Amount], 0.95) "Percentile amount"',
  ],
  [
    'the last day of each shop',
    async (page) => {
      await make(page, 'Stock / Units');
      await choose(page, word(page, 'How to take it together'), 'Last day');
      await pick(page, word(page, 'For which one a day of its own'), 'Stock / Shop');
      await shut(page);
    },
    'units = LAST(Stock[Units] BY Stock[Shop]) "Last day units"',
  ],
  [
    'the days up to the sales',
    async (page) => {
      await make(page, 'Metrics / Target');
      await add(page, 'Over time', 'Up to the last day of…', 'Sales');
    },
    'target_2 = target UP TO Sales "Target 2" currency',
  ],
  [
    'a number that the slider picks',
    async (page) => {
      await make(page, 'Orders / Count of rows');
      await add(page, 'Only where…', 'Orders / Units');
      await page.getByRole('button', { name: 'More', exact: true }).click();
      await shut(page);
    },
    'orders_2 = COUNT(Orders) WHERE Orders[Units] > 5 "Orders, Units > 5"',
  ],
  [
    'one thing or another',
    async (page) => {
      await make(page, 'Metrics / Against target');
      await add(page, 'More', 'Only if');
      await page.getByRole('button', { name: 'More', exact: true }).click();
      await shut(page);
      await pick(page, word(page, 'Otherwise'), 'A number');
      await page.getByRole('button', { name: '1', exact: true }).click();
    },
    'against_target_2 = IF(gap > 145000, gap, 1) "Against target 2" currency',
  ],
  [
    'two conditions, of which one has to hold',
    async (page) => {
      await make(page, 'Metrics / Revenue');
      await add(page, 'Only where…', 'Shops / Region');
      await tick(page, 'North');
      await shut(page);
      await pick(page, page.getByRole('button', { name: 'Condition' }), 'Calendar / Year');
      await tick(page, 'FY2026');
      await shut(page);
      await choose(page, word(page, 'How they go together'), 'Any of these');
    },
    'revenue_2 = revenue WHERE Shops[Region] = "North" OR Calendar[Year] = 2026 "Revenue, North, Year 2026" currency',
  ],
  [
    'rows of a day and later',
    async (page) => {
      await make(page, 'Metrics / Revenue');
      await add(page, 'Only where…', 'Calendar / Date');
      await page.getByRole('button', { name: 'Month before' }).click();
      await page.getByRole('button', { name: /^15 / }).click();
    },
    'revenue_2 = revenue WHERE Calendar[Date] >= 2026-05-15 "Revenue, from 2026-05-15" currency',
  ],
];

for (const [name, build, expected] of BUILT)
  test(`made from menus alone: ${name}`, async ({ page }) => {
    await start(page);
    await build(page);
    await expect(line(page)).toHaveValue(expected);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(now(page)).toHaveText(/\d/);
    // It is in the model, and so in the list and on the page.
    const own = expected.split(' ')[0]!;
    await expect(placed(page, own)).toHaveCount(1);
    await expect(list(page).locator('[aria-current]')).toHaveCount(1);
  });

test('the line moves the menus while it is typed, and the model takes it with Enter', async ({
  page,
}) => {
  await start(page);
  await line(page).fill('revenue = SUM(Sales[Revenue]) / 1000 "Revenue" currency');
  await expect(word(page, 'What to do')).toHaveText('Divided by');
  await expect(now(page)).toHaveText('$10,277');
  await expect(placed(page, 'revenue')).toHaveText('$4,323,418');
  await line(page).press('Enter');
  await expect(placed(page, 'revenue')).toHaveText('$4,323');

  // What is wrong is said, and changes nothing.
  await line(page).fill('revenue = SUM(Sales[Revenu])');
  await expect(page.getByRole('alert')).toBeVisible();
  await line(page).press('Enter');
  await expect(placed(page, 'revenue')).toHaveText('$4,323');
  await line(page).press('Escape');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(line(page)).toHaveValue('revenue = SUM(Sales[Revenue]) / 1000 "Revenue" currency');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(placed(page, 'revenue')).toHaveText('$4,323,418');
  await expect(word(page, 'What to do')).toHaveCount(0);
});

test('a metric cannot be made of itself', async ({ page }) => {
  await start(page);
  await line(page).fill('revenue = gap + 1');
  await expect(page.getByRole('alert')).toBeVisible();
  await line(page).press('Enter');
  await expect(placed(page, 'revenue')).toHaveText('$4,323,418');
  await line(page).press('Escape');
  // The menus leave out those that are made of it.
  await panel(page).getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Plus…' }).click();
  const metrics = page.locator('.dm-panel').getByRole('group', { name: 'Metrics' });
  await expect(metrics.getByRole('button', { name: 'Cost' })).toBeVisible();
  await expect(metrics.getByRole('button', { name: 'Profit' })).toHaveCount(0);
});

test('another name goes to every line that uses it', async ({ page }) => {
  await start(page);
  await line(page).fill('income = SUM(Sales[Revenue]) "Revenue" currency good:up');
  await line(page).press('Enter');
  await list(page).getByRole('button', { name: 'Profit' }).click();
  await expect(line(page)).toHaveValue(/income/);
  await expect(placed(page, 'profit')).toHaveText('$1,511,751');
});

test('a label, and how the number looks', async ({ page }) => {
  await start(page);
  await page.getByRole('textbox', { name: 'Name of the metric' }).fill('Sales in all');
  await page.keyboard.press('Enter');
  await expect(list(page).getByRole('button', { name: 'Sales in all' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Decimals' }).click();
  await page.getByRole('option', { name: '2', exact: true }).click();
  await expect(line(page)).toHaveValue(
    'revenue = SUM(Sales[Revenue]) "Sales in all" currency2 good:up',
  );
});

test('a share of a metric is shown as one', async ({ page }) => {
  await start(page);
  await add(page, 'Share of…', 'All of Shops');
  await expect(line(page)).toHaveValue(
    'revenue = SUM(Sales[Revenue]) SHARE OF ALL Shops "Share of revenue" percent good:up',
  );
  await page.getByRole('button', { name: 'Remove this step' }).click();
  await expect(line(page)).toHaveValue('revenue = SUM(Sales[Revenue]) "Revenue" currency good:up');
});

test('a step goes away again, and nothing half done is saved', async ({ page }) => {
  await start(page);
  const before = await line(page).inputValue();
  await add(page, 'Only where…', 'Shops / Region');
  await expect(page.getByRole('checkbox', { name: 'North' })).toBeVisible();
  await shut(page);
  await expect(page.getByText('Choose what is missing.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await expect(page.getByRole('textbox', { name: 'Name of the metric' })).toHaveValue('Revenue');
  await expect(line(page)).toHaveValue(before);
  await page.getByRole('button', { name: 'Remove this step' }).click();
  await expect(page.getByText('Choose what is missing.')).toHaveCount(0);
  await expect(line(page)).toHaveValue(before);
  // The keys stay in the panel.
  await expect(panel(page).locator(':focus')).toHaveCount(1);
});

test('only the keyboard', async ({ page }) => {
  await start(page);
  await panel(page).getByRole('button', { name: 'Add', exact: true }).focus();
  const at = (name: string) =>
    expect(page.getByRole('menuitem', { name, exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await at('Only where…');
  await page.keyboard.press('ArrowDown');
  await at('Compare');
  await page.keyboard.press('ArrowRight');
  await at('Growth from last year');
  await page.keyboard.press('Enter');
  await expect(line(page)).toHaveValue(/AT LAST YEAR/);
  await expect(panel(page).locator(':focus')).toHaveCount(1);
  // A name opens with one press, and the arrows go along the list.
  await list(page).getByRole('button', { name: 'Cost', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(line(page)).toHaveValue(/^profit /);
});

test('the list: a field makes a metric, one that is used stays, and both can be dragged', async ({
  page,
}) => {
  await start(page);
  await list(page).getByRole('button', { name: 'Stock' }).click();
  await list(page).getByRole('button', { name: /Units/ }).click();
  await panel(page).getByRole('button', { name: 'New metric' }).click();
  await expect(line(page)).toHaveValue('units = SUM(Stock[Units]) "Units"');
  await list(page).getByRole('button', { name: 'Units', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(placed(page, 'units')).toHaveCount(0);
  await expect(page.getByText('This metric is not here any more.')).toBeVisible();
  await list(page).getByRole('button', { name: 'Revenue', exact: true }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /^Delete/ })).toBeDisabled();
  await page.keyboard.press('Escape');

  await list(page).getByRole('button', { name: 'Cost' }).dragTo(page.locator('main dl'));
  await expect(page.getByText('On the page: cost')).toBeVisible();
  await list(page)
    .getByRole('button', { name: /Region/ })
    .dragTo(page.locator('main dl'));
  await expect(page.getByText('On the page: cost, Shops[Region]')).toBeVisible();
});

test('a long name is cut short inside the list', async ({ page }) => {
  await start(page);
  await page.getByRole('textbox', { name: 'Name of the metric' }).fill('Revenue '.repeat(12));
  await page.keyboard.press('Enter');
  const [item, all] = [list(page).locator('[aria-current]'), list(page)];
  await expect(item).toContainText('Revenue Revenue');
  const right = async (one: Locator) => {
    const box = (await one.boundingBox())!;
    return box.x + box.width;
  };
  expect(await right(item)).toBeLessThanOrEqual(await right(all));
});

test('a list is found by typing, also by the name of its table', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'New metric', exact: true }).click();
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.keyboard.type('stock');
  const found = page.locator('.dm-panel').getByRole('button');
  await expect(found).toHaveText(['Count of rows', 'Counted', 'Shop', 'Units']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(line(page)).toHaveValue('units = SUM(Stock[Units]) "Units"');
});

test('a condition goes together with the last one alone', async ({ page }) => {
  await start(page);
  await add(page, 'Only where…', 'Shops / Region');
  await tick(page, 'North');
  await shut(page);
  await page.getByRole('button', { name: 'Condition' }).click();
  await page.getByRole('button', { name: 'Or, with the last one' }).click();
  await find(page, 'Shops / Region');
  await tick(page, 'East');
  await shut(page);
  await expect(line(page)).toHaveValue(
    /WHERE Shops\[Region\] = "North" OR Shops\[Region\] = "East"/,
  );
});

test('the list folds away and stays so', async ({ page }) => {
  await start(page);
  await list(page).getByRole('button', { name: 'Fields', exact: true }).click();
  await list(page).getByRole('button', { name: 'What if', exact: true }).click();
  await list(page).getByRole('button', { name: 'Metrics', exact: true }).click();
  await list(page).getByRole('button', { name: 'Hierarchies', exact: true }).click();
  await expect(list(page).getByRole('listitem')).toHaveCount(0);
  await page.reload();
  await panel(page).waitFor();
  await expect(list(page).getByRole('listitem')).toHaveCount(0);
  await list(page).getByRole('button', { name: 'Metrics', exact: true }).click();
  await expect(list(page).getByRole('button', { name: 'Cost' })).toBeVisible();
});

test('something goes on the page without dragging', async ({ page }) => {
  await start(page);
  await pick(page, page.getByRole('button', { name: 'Insert' }), 'Metrics / Margin');
  await expect(page.getByText('On the page: margin')).toBeVisible();
  // With the keys alone.
  await list(page).getByRole('button', { name: 'Cost' }).focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menuitem', { name: 'Add to the page' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('On the page: margin, cost')).toBeVisible();
});

test('read only shows everything and changes nothing', async ({ page }) => {
  await start(page, '/?show=read');
  await expect(word(page, 'How to take it together')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Add', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New metric', exact: true })).toHaveCount(0);
  await expect(line(page)).toHaveAttribute('readonly');
});
