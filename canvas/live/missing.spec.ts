// A table whose data is not there. Only what needs it waits, and every other number is the same as before.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { ONE_PAGES, ONE_WIDGETS } from '../alone/shops';
import { writeShops } from './harbour';
import { eachWithAnEngine, engine } from './started';

eachWithAnEngine();

const PATH = 'shops.dash';
const top = (page: Page) => page.locator('.db-top');
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);

async function openWithout(
  page: Page,
  table: string | null,
  more?: Parameters<typeof writeShops>[2],
) {
  writeShops(engine.root, PATH, more);
  if (table) rmSync(join(engine.root, `data/${table}.csv`));
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(widget(page, 'revenue').locator('.db-shown')).toContainText(/[$€]|Waits/);
  await page.waitForTimeout(300);
}
const said = (page: Page): Promise<Record<string, string>> =>
  page
    .locator('[data-widget]')
    .evaluateAll((all) =>
      Object.fromEntries(
        all.map((one) => [(one as HTMLElement).dataset.widget!, (one as HTMLElement).innerText]),
      ),
    );

/** The widgets whose words are not those that they have with all tables. */
const others = (now: Record<string, string>, before: Record<string, string>) =>
  Object.keys(before).filter((id) => now[id] !== before[id]);

test('only what needs the missing table waits, and it comes in by itself', async ({ page }) => {
  await openWithout(page, null);
  const before = await said(page);
  const file = join(engine.root, 'data/targets.csv');
  const rows = readFileSync(file);

  rmSync(file);
  await expect(widget(page, 'months')).toContainText('Waits for the table Targets.', {
    timeout: 15_000,
  });
  await expect(top(page)).toContainText('there is no file at data/targets.csv');
  expect(others(await said(page), before)).toEqual(['target', 'months']);
  // In a small widget its sentence would leave no room for that.
  await expect(widget(page, 'target')).not.toContainText('Show Revenue');
  // The others can still be clicked and filtered.
  await widget(page, 'region').getByText('North').click();
  await expect(widget(page, 'revenue')).toContainText('$473,111');
  await widget(page, 'region').getByText('All').click();

  writeFileSync(file, rows);
  await expect(widget(page, 'months')).not.toContainText('Waits', { timeout: 15_000 });
  await expect(top(page)).not.toContainText('no file');
  expect(others(await said(page), before)).toEqual([]);
});

test('a filter that cannot be read stops what it would change', async ({ page }) => {
  await openWithout(page, null);
  const before = await said(page);
  // Region is in Shops, which the sales are linked to.
  await openWithout(page, 'shops');
  const now = await said(page);
  expect(others(now, before)).toEqual(['region', 'shop', 'regions']);
  expect(now.regions).toContain('It may be in Shops, which has no data yet.');

  // This one holds North from the start, so revenue would be that of all shops.
  const region = { type: 'filter', sentence: 'Filter by Region as buttons', start: ['North'] };
  const place = { x: 16, y: 0, w: 20, h: 4 };
  const more = { widgets: { region: { page: 'overview', place, ...region } } };
  await openWithout(page, 'shops', more);
  const held = await said(page);
  for (const id of ['revenue', 'profit', 'orders', 'months'])
    expect(held[id], id).toContain('Waits for the table Shops.');
  // And here Targets is missing, which no region is behind.
  await openWithout(page, 'targets', more);
  await expect(widget(page, 'revenue')).toContainText('$473,111');
});

test('a page about a thing in the missing table shows no number of everything', async ({
  page,
}) => {
  await openWithout(page, 'shops', { pages: ONE_PAGES, widgets: ONE_WIDGETS });
  await page.getByText('One shop').first().click();
  await expect(widget(page, 'shop-revenue')).toContainText('Waits for the table Shops.');
  await expect(widget(page, 'shop-margin')).toContainText('Waits for the table Shops.');
  // This one leaves the shop out.
  await expect(widget(page, 'all-shops')).toContainText(/[$€]/);
});

test('numbers in words, and the last table, wait too', async ({ page }) => {
  await openWithout(page, 'sales');
  await expect(widget(page, 'headline')).toContainText('Error');
  await expect(widget(page, 'headline')).toContainText('Waits for the table Sales.');
  await expect(widget(page, 'region')).toContainText('North');
  // Without any table there is nothing but the reasons.
  for (const one of ['shops', 'targets']) rmSync(join(engine.root, `data/${one}.csv`));
  await expect(top(page)).toContainText('data/shops.csv', { timeout: 15_000 });
  await expect(top(page)).toContainText('data/sales.csv');
});

/** Saves the dashboard, and opens the file. */
async function saved(page: Page, browser: Browser): Promise<Page> {
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: 'HTML file' }).click();
  const saving = page.getByRole('dialog', { name: 'Save as an HTML file' });
  await expect(saving.getByRole('status')).toContainText('It opens in any browser', {
    timeout: 20_000,
  });
  await saving.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'The HTML file is ready.' })).toBeVisible();
  const file = join(engine.root, 'build/shops.html');
  expect(existsSync(file)).toBe(true);
  const opened = await (await browser.newContext()).newPage();
  await opened.goto(pathToFileURL(file).href);
  await expect(widget(opened, 'revenue').locator('.db-shown')).toContainText(/[$€]|Waits/);
  await opened.waitForTimeout(300);
  return opened;
}

for (const table of ['targets', 'shops', 'sales'])
  test(`a saved file waits for the same as the canvas, without ${table}`, async ({
    page,
    browser,
  }) => {
    await openWithout(page, table);
    const canvas = await said(page);
    const file = await saved(page, browser);
    expect(await said(file)).toEqual(canvas);
    const name = table[0]!.toUpperCase() + table.slice(1);
    await expect(top(file)).toContainText(
      `The table ${name} had no data when this file was saved.`,
    );
    // Where the files of the project are is nothing for whoever reads this one.
    await expect(top(file)).not.toContainText('.csv');
    if (table === 'targets') {
      await widget(file, 'region').getByText('North').click();
      await expect(widget(file, 'revenue')).toContainText('$473,111');
      await expect(widget(file, 'months')).toContainText('Waits for the table Targets.');
    }
  });
