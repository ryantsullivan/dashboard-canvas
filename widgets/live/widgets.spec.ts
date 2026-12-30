import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { DAY, tables } from '../demo/data.ts';

// The bars that scroll are there, as one test takes hold of one.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'], ...launch() } });
function launch() {
  const executablePath = process.env.PW_CHROMIUM_PATH;
  return executablePath ? { executablePath } : {};
}

const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);
const big = (page: Page, id: string) => widget(page, id).locator('.db-big');
const rows = (page: Page, id: string) => widget(page, id).locator('tbody tr');
const placeOf = (page: Page, id: string) => widget(page, id).evaluate((el) => el.style.transform);

const open = async (page: Page, path = '/') => {
  await page.goto(path);
  await page.locator('.db-table tbody tr').first().waitFor();
};

/** Added up here, in cents and without the metrics engine. */
function sum(column: string, from: string, to: string, shops?: string[]) {
  const sales = tables().find((table) => table.name === 'Sales')!;
  const of = (name: string) => sales.columns.find((c) => c.name === name)!.values;
  const [days, names, values] = [of('Date'), of('Shop'), of(column)] as [
    string[],
    string[],
    number[],
  ];
  let cents = 0;
  values.forEach((value, i) => {
    if (days[i]! >= from && days[i]! <= to && (!shops || shops.includes(names[i]!)))
      cents += Math.round(value * 100);
  });
  return cents / 100;
}
const millions = (n: number) => `$${(n / 1e6).toFixed(2)}M`;
const whole = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const [FROM, TO] = ['2025-02-01', '2026-01-31'];

for (const colorScheme of ['light', 'dark'] as const)
  test(`no accessibility problems, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const clean = async () =>
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await open(page, '/?show=states');
    // What waits is fainter on purpose, for a moment.
    const { violations } = await new AxeBuilder({ page }).exclude('[data-waiting]').analyze();
    expect(violations).toEqual([]);
    await open(page);
    await clean();
    await page.getByRole('button', { name: 'Harbour', exact: true }).click();
    await clean();
    await page.getByRole('button', { name: /^Shop / }).click();
    await clean();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Dates / }).click();
    await clean();
    await page.getByRole('button', { name: 'Other dates' }).click();
    await clean();
  });

test('the numbers are those of the data', async ({ page }) => {
  await open(page);
  const year = sum('Revenue', FROM, TO);
  await expect(big(page, 'revenue')).toHaveText(millions(year));
  await expect(widget(page, 'shops').locator('tfoot td').first()).toHaveText(whole(year));
  const before = sum('Revenue', '2024-02-01', '2025-01-31');
  const change = `${((year / before - 1) * 100).toFixed(1)}%`;
  await expect(widget(page, 'revenue').locator('.db-change b')).toHaveText(`Up ${change}`);
  await big(page, 'revenue').hover();
  await expect(page.getByRole('tooltip')).toHaveText(whole(year));
});

test('a target for days without sales says so, and one for a month that is over does not', async ({
  page,
}) => {
  await open(page, '/?show=states');
  const message = 'Sales has numbers up to 17 Jun 2026, and Targets up to 30 Jun 2026.';
  const beside = page.locator('[data-pattern="a-target-for-longer"] .db-change');
  await expect(beside).toContainText('against target, data to 17 Jun');
  await expect(beside.locator('b')).not.toHaveAttribute('data-good');
  await beside.hover();
  await expect(page.getByRole('tooltip')).toContainText(message);
  const alone = page.locator('[data-pattern="longer-in-one-number"] .db-change');
  await expect(alone).toContainText('Data to 17 Jun');
  await open(page);
  // The year that is over, and a table that has June.
  await expect(widget(page, 'target').locator('.db-change')).not.toContainText('data to');
  await widget(page, 'dates').getByRole('button').click();
  await page.getByRole('button', { name: 'This month', exact: true }).click();
  await expect(widget(page, 'target').locator('.db-change')).toContainText('data to 17 Jun');
  // On one line, however long it is, with all of it in the tooltip.
  const note = widget(page, 'months').locator('.db-note');
  await expect(note).toContainText(message);
  expect((await note.boundingBox())!.height).toBeLessThan(24);
  await widget(page, 'months').getByRole('button').last().focus();
  await page.keyboard.press('Tab');
  await expect(note).toBeFocused();
  await expect(page.getByRole('tooltip')).toContainText(message);
});

test('a change of less than 1% has no color, and points of a small rate do', async ({ page }) => {
  await open(page, '/?show=states');
  const change = (id: string) => page.locator(`[data-pattern="${id}"] .db-change b`);
  for (const id of ['hardly-grown', 'hardly-more']) {
    await expect(change(id)).toContainText('Up');
    await expect(change(id)).not.toHaveAttribute('data-good');
  }
  await expect(change('points-of-a-small-rate')).toHaveAttribute('data-good', 'yes');
  await expect(change('less-is-good')).toHaveAttribute('data-good');
});

test('a filter changes everything but itself, and shows at the top', async ({ page }) => {
  await open(page);
  const region = page.getByRole('group', { name: 'Region', exact: true }).last();
  await region.getByRole('button', { name: 'North' }).click();
  const north = ['Harbour', 'Old Mill', 'Lighthouse'];
  await expect(big(page, 'revenue')).toHaveText(millions(sum('Revenue', FROM, TO, north)));
  await expect(rows(page, 'shops')).toHaveCount(3);
  await expect(region.getByRole('button')).toHaveCount(5);
  await region.getByRole('button', { name: 'East' }).click();
  await expect(rows(page, 'shops')).toHaveCount(6);
  await page.getByRole('button', { name: 'Clear Region: North, East' }).click();
  await expect(rows(page, 'shops')).toHaveCount(12);
  await region.getByRole('button', { name: 'West' }).click();
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(big(page, 'revenue')).toHaveText(millions(sum('Revenue', '2024-01-01', DAY)));
  await expect(widget(page, 'revenue')).toContainText('Pick dates to compare.');
});

test('the list of a filter takes several, by pointer and keys, and leaves the board alone', async ({
  page,
}) => {
  await open(page);
  const was = await placeOf(page, 'shop');
  await page.getByRole('button', { name: /^Shop / }).click();
  const list = page.getByRole('dialog', { name: 'Shop' });
  await list.getByRole('checkbox', { name: 'Harbour' }).click();
  await list.getByRole('checkbox', { name: 'Station' }).click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Space');
  await expect(list.getByRole('checkbox', { name: 'Station' })).not.toBeChecked();
  await list.getByRole('searchbox').fill('old');
  await expect(list.getByRole('checkbox')).toHaveCount(1);
  await page.keyboard.press('Delete');
  // A press outside only closes it, also on another widget.
  const box = (await widget(page, 'target').boundingBox())!;
  await page.mouse.click(box.x + 20, box.y + 20);
  await expect(list).toBeHidden();
  await expect(widget(page, 'target')).not.toHaveAttribute('data-selected');
  await expect(widget(page, 'shop')).toHaveAttribute('data-selected');
  expect(await placeOf(page, 'shop')).toBe(was);
  await expect(rows(page, 'shops')).toHaveCount(12);
  await expect(big(page, 'revenue')).toHaveText(whole(sum('Revenue', FROM, TO, ['Harbour'])));
});

test('buttons that do not all fit are a menu, and come back with the room', async ({ page }) => {
  await open(page);
  const region = widget(page, 'region');
  await expect(region.getByRole('button', { name: 'West' })).toBeVisible();
  await page.setViewportSize({ width: 820, height: 860 });
  await expect(region.getByRole('button')).toHaveCount(1);
  await region.getByRole('button', { name: 'Region All' }).click();
  await page.getByRole('checkbox', { name: 'West' }).click();
  await expect(rows(page, 'shops')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 860 });
  await expect(region.getByRole('button', { name: 'West' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('a press on a header puts the rows in order, and one more the other way', async ({ page }) => {
  await open(page);
  const header = widget(page, 'shops').getByRole('columnheader', { name: 'Margin' });
  await header.getByRole('button').click();
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  await expect(rows(page, 'shops').first()).toContainText('Lighthouse');
  await header.getByRole('button').click();
  await expect(rows(page, 'shops').first()).toContainText('Airfield');
  await header.getByRole('button').click();
  await expect(header).not.toHaveAttribute('aria-sort');
  await expect(rows(page, 'shops').first()).toContainText('Airfield');
});

test('a press on a name filters the page, and the other rows stand back', async ({ page }) => {
  await open(page);
  const orchard = page.getByRole('button', { name: 'Orchard', exact: true });
  await orchard.click();
  await expect(rows(page, 'shops')).toHaveCount(12);
  await expect(widget(page, 'shops').locator('[data-aside]')).toHaveCount(11);
  await expect(big(page, 'revenue')).toHaveText(whole(sum('Revenue', FROM, TO, ['Orchard'])));
  await expect(widget(page, 'shops')).toContainText('Total of all');
  await orchard.click();
  await expect(widget(page, 'shops').locator('[data-aside]')).toHaveCount(0);
});

test('the usual dates follow the data and the calendar', async ({ page }) => {
  await open(page);
  const dates = page.getByRole('button', { name: /^Dates / });
  await expect(dates).toContainText('1 Feb 2025 – 31 Jan 2026');
  await dates.click();
  await page.getByRole('button', { name: 'This quarter' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(dates).toContainText('1 May – 17 Jun 2026');
  await expect(widget(page, 'revenue')).toContainText('same days');
  await dates.click();
  await page.getByRole('button', { name: 'Last 7 days' }).click();
  await expect(big(page, 'revenue')).toHaveText(whole(sum('Revenue', '2026-06-11', DAY)));
});

test('any two days, by pointer, by keys and typed', async ({ page }) => {
  await open(page);
  const dates = page.getByRole('button', { name: /^Dates / });
  const other = async () => {
    await dates.click();
    await page.getByRole('button', { name: 'Other dates' }).click();
  };
  const day = (name: string) => page.getByRole('button', { name, exact: true });

  await other();
  await day('20 Jan 2026').click();
  await day('5 Jan 2026').click();
  await expect(dates).toContainText('5 – 20 Jan 2026');
  await expect(big(page, 'revenue')).toHaveText(whole(sum('Revenue', '2026-01-05', '2026-01-20')));

  await other();
  await day('20 Jan 2026').focus();
  await page.keyboard.press('PageDown');
  await expect(day('20 Feb 2026')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(day('27 Feb 2026')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dates).toContainText('20 – 27 Feb 2026');

  await other();
  await page.getByRole('textbox', { name: 'From' }).fill('6/7/2026');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'From' })).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('textbox', { name: 'From' }).fill('1 Feb 2026');
  await page.keyboard.press('Enter');
  await expect(dates).toContainText('1 – 27 Feb 2026');
});

test('a long table scrolls under its header and over its total, and its bar drags no widget', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await open(page, '/');
  const table = widget(page, 'months');
  await page.getByRole('button', { name: 'Clear Dates: Last year' }).click();
  await expect(rows(page, 'months')).toHaveCount(20);
  const area = table.locator('.db-rows');
  const box = (await area.boundingBox())!;
  const was = await placeOf(page, 'months');
  await page.mouse.move(box.x + box.width - 4, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 4, box.y + box.height - 60, { steps: 6 });
  await page.mouse.up();
  expect(await area.evaluate((el) => el.scrollTop)).toBeGreaterThan(50);
  expect(await placeOf(page, 'months')).toBe(was);
  await expect(table.getByRole('columnheader', { name: 'Month' })).toBeInViewport({ ratio: 1 });
  await expect(table.locator('tfoot tr')).toBeInViewport({ ratio: 0.9 });
  await expect(table).toContainText('10 more');
  await table.getByRole('button', { name: 'Show' }).click();
  await expect(rows(page, 'months')).toHaveCount(30);
});

test('a slider and a search box leave only what fits', async ({ page }) => {
  await open(page, '/?show=states');
  const left = page.getByRole('region', { name: 'Left' }).locator('tbody tr');
  await expect(left).toHaveText([/^Mill Lane/, /^Old Mill/]);
  await page.locator('[data-pattern="a-search-box"]').getByRole('searchbox').fill('');
  const from = page.getByRole('slider', { name: 'Orders a day, from' });
  const to = page.getByRole('slider', { name: 'Orders a day, to' });
  await from.focus();
  // The ends never pass each other.
  await page.keyboard.press('End');
  await expect(from).toHaveValue('60');
  await page.keyboard.press('Home');
  const box = (await to.boundingBox())!;
  const x = (value: number) => box.x + 8 + ((box.width - 16) * (value - 2)) / 142;
  await page.mouse.move(x(60), box.y + 12);
  await page.mouse.down();
  await page.mouse.move(x(150), box.y + 12, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('[data-pattern="a-slider"]')).toContainText('All');
  await expect(left).toHaveCount(12);
});
