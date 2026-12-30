// A page about one thing: opened from a row, a number or what is picked, in the canvas and in a saved file.
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { ONE_PAGES, ONE_WIDGETS } from '../alone/shops';
import { writeShops } from './harbour';
import { eachWithAnEngine, engine } from './started';
import { themed } from './themed';

eachWithAnEngine();
test.use({ actionTimeout: 10_000 });

const PATH = 'reports/shops.dash';
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`).first();
const big = (page: Page, id: string) => widget(page, id).locator('.db-big');
const about = (page: Page) => page.locator('.db-about .db-picker');
const back = (page: Page) =>
  page.locator('.db-about').getByRole('button', { name: 'Back', exact: true });
const row = (page: Page, id: string, name: string) =>
  widget(page, id).locator('tbody tr', { hasText: name }).first();
/** The first number of a row, as it stands there. */
const inRow = async (page: Page, id: string, name: string) =>
  (await row(page, id, name).locator('td').first().innerText()).trim();
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
/** What a number says, once none is on its way. */
const number = async (page: Page, id: string) => {
  await page.waitForTimeout(250);
  return big(page, id).innerText();
};

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

async function open(page: Page, more: Parameters<typeof writeShops>[2] = {}) {
  writeShops(engine.root, PATH, {
    ...more,
    pages: { ...ONE_PAGES, ...more.pages },
    widgets: { ...ONE_WIDGETS, ...more.widgets },
  });
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(big(page, 'revenue')).toHaveText(/\$/);
}
async function save(page: Page, browser: Browser): Promise<Page> {
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: 'HTML file' }).click();
  const saving = page.getByRole('dialog', { name: 'Save as an HTML file' });
  await expect(saving.getByRole('status')).toContainText('It opens in any browser', {
    timeout: 60_000,
  });
  await saving.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'The HTML file is ready.' })).toBeVisible();
  const file = await (await browser.newContext()).newPage();
  file.on('pageerror', (error) => problems.push(String(error)));
  await file.goto(pathToFileURL(join(engine.root, 'build/reports/shops.html')).href);
  return file;
}
const toPage = (page: Page, name: string) =>
  page.getByRole('navigation', { name: 'Pages' }).getByText(name, { exact: true }).click();
const picture = async (page: Page, name: string) => {
  if (!process.env.PICTURES) return;
  mkdirSync(process.env.PICTURES, { recursive: true });
  await page.screenshot({ path: join(process.env.PICTURES, `${name}.png`) });
};
const axe = async (page: Page) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await themed(page, colorScheme);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
};
const said = async (page: Page) => {
  await page.waitForTimeout(250);
  return page
    .locator('.db-main .db-shown')
    .evaluateAll((all) => all.map((one) => (one as HTMLElement).innerText));
};

test('a row opens the page about its shop, with everything that was picked, and Back', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await open(page);
  const file = await save(page, browser);
  await page.reload();
  for (const where of [page, file]) {
    // This year is set by the filter of the page, and a month and a region are picked in tables.
    await widget(where, 'months').getByRole('button', { name: 'Mar 2026', exact: true }).click();
    const north = widget(where, 'regions').getByRole('button', { name: 'North', exact: true });
    await north.click();
    await north.click();
    await expect(row(where, 'regions', 'Harbour')).toBeVisible();
    const revenue = await inRow(where, 'regions', 'Harbour');
    const before = await said(where);

    await row(where, 'regions', 'Harbour').locator('td').first().click({ button: 'right' });
    await picture(where, `${where === file ? 'file' : 'canvas'}-menu`);
    await item(where, 'Open Harbour').click();
    await expect(about(where)).toHaveText(/Shop\s*Harbour/);
    await expect(back(where)).toBeFocused();
    // The same number as in the row that it came from.
    expect(await number(where, 'shop-revenue')).toBe(revenue);
    // The dates came along into the filter that this page has, and the month to the line at the top.
    await expect(widget(where, 'shop-dates')).toContainText('This year');
    await expect(where.getByRole('button', { name: 'Clear Month: Mar 2026' })).toBeVisible();
    await picture(where, `${where === file ? 'file' : 'canvas'}-shop`);
    if (where === page) await axe(where);

    // Without the month, there are more.
    await where.getByRole('button', { name: 'Clear Month: Mar 2026' }).click();
    await expect.poll(() => number(where, 'shop-revenue')).not.toBe(revenue);
    await back(where).click();
    await expect(where.locator('.db-about')).toHaveCount(0);
    expect(await said(where)).toEqual(before);
    await expect(where.getByRole('button', { name: 'Clear Month: Mar 2026' })).toBeVisible();
  }
});

test('the menu at the top goes to another shop, and the page never adds all of them up', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await open(page, {
    lines: 'typical = MEDIAN(Sales[Revenue])\n',
    widgets: {
      // It does not add up, so a file has to keep the answer for each shop.
      median: {
        ...{ page: 'shop', place: { x: 0, y: 32, w: 16, h: 8 } },
        ...{ type: 'data', sentence: 'Show typical as a big number' },
      },
    },
  });
  const file = await save(page, browser);
  await page.reload();
  for (const where of [page, file]) {
    await toPage(where, 'One shop');
    const first = await about(where).innerText();
    await expect(back(where)).toHaveCount(0);
    const one = await number(where, 'shop-revenue');
    const all = await number(where, 'all-shops');
    const typical = await number(where, 'median');
    expect(one).not.toBe(all);
    await about(where).click();
    await expect(where.locator('.db-one[aria-pressed="true"]')).toHaveCount(1);
    await picture(where, `${where === file ? 'file' : 'canvas'}-choose`);
    await where.getByRole('button', { name: 'Station', exact: true }).click();
    await expect(about(where)).toHaveText(/Station/);
    expect(await about(where).innerText()).not.toBe(first);
    await expect.poll(() => number(where, 'shop-revenue')).not.toBe(one);
    expect(await number(where, 'all-shops')).toBe(all);
    expect(await number(where, 'median')).not.toBe(typical);
  }
  expect(await said(file)).toEqual(await said(page));
});

test('what is picked opens with a button, and Escape and the browser go back', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await open(page);
  const file = await save(page, browser);
  await page.reload();
  for (const where of [page, file]) {
    where.setDefaultTimeout(10_000);
    const button = where.getByRole('button', { name: 'Open Station' });
    await expect(where.locator('.db-open-picked')).toHaveCount(0);
    const shop = widget(where, 'shop').locator('button').first();
    await shop.click();
    await where.getByRole('checkbox', { name: 'Station' }).first().check();
    await where.keyboard.press('Escape');
    await expect(button).toBeVisible();
    const revenue = await number(where, 'revenue');
    await picture(where, `${where === file ? 'file' : 'canvas'}-button`);
    await button.click();
    await expect(about(where)).toHaveText(/Station/);
    expect(await number(where, 'shop-revenue')).toBe(revenue);
    await where.keyboard.press('Escape');
    await expect(where.locator('.db-about')).toHaveCount(0);
    await expect(shop).toContainText('Station');
    // Two of them are no one shop.
    await shop.click();
    await where.getByRole('checkbox', { name: 'Harbour' }).first().check();
    await where.keyboard.press('Escape');
    await expect(where.locator('.db-open-picked')).toHaveCount(0);
  }
  // A number of the page stands for what is picked too, and the browser's own Back leads back.
  await widget(file, 'shop').locator('button').first().click();
  await file.getByRole('checkbox', { name: 'Harbour' }).first().uncheck();
  await file.keyboard.press('Escape');
  await big(file, 'revenue').click({ button: 'right' });
  await item(file, 'Open Station').click();
  await expect(about(file)).toHaveText(/Station/);
  await widget(file, 'shop-months').getByRole('button', { name: 'Open large' }).click();
  await expect(file.locator('.db-large')).toBeVisible();
  await file.goBack();
  await expect(file.locator('.db-large')).toHaveCount(0);
  await expect(about(file)).toHaveText(/Station/);
  await file.goBack();
  await expect(file.locator('.db-about')).toHaveCount(0);
  await expect(widget(file, 'shop')).toContainText('Station');
});

test('a page gets what it is about in its menu, and where two fit both are offered', async ({
  page,
}) => {
  await open(page, { pages: { staff: { title: 'Staff', order: 4 } } });
  const read = () =>
    JSON.parse(readFileSync(join(engine.root, PATH, 'pages/staff.json'), 'utf8')) as object;
  const entry = page.locator('.db-page-open', { hasText: 'Staff' });
  await entry.click({ button: 'right' });
  await item(page, 'About').hover();
  await picture(page, 'canvas-about');
  await page.getByRole('menuitemcheckbox', { name: 'Shop', exact: true }).click();
  await expect.poll(read).toEqual({ title: 'Staff', about: 'Shops[Shop]', order: 4 });

  await toPage(page, 'Shop by shop');
  await row(page, 'size-of-shops', 'Harbour').locator('td').first().click({ button: 'right' });
  await item(page, 'Open Harbour').hover();
  await expect(item(page, 'One shop')).toBeVisible();
  await item(page, 'Staff').click();
  await expect(about(page)).toHaveText(/Harbour/);

  await entry.click({ button: 'right' });
  await item(page, 'About').hover();
  await page.getByRole('menuitemcheckbox', { name: 'Everything' }).click();
  await expect.poll(read).toEqual({ title: 'Staff', order: 4 });
  await expect(about(page)).toHaveCount(0);
});

test('a widget that is large opens the page too, and Back brings it back', async ({ page }) => {
  await open(page);
  await toPage(page, 'Shop by shop');
  await widget(page, 'size-of-shops').locator('tbody td').first().dblclick();
  const large = page.locator('.db-large');
  await large.locator('tbody tr', { hasText: 'Harbour' }).locator('td').first().click({
    button: 'right',
  });
  await item(page, 'Open Harbour').click();
  await expect(about(page)).toHaveText(/Harbour/);
  await expect(large).toHaveCount(0);
  await back(page).click();
  await expect(large).toBeVisible();
});

test('what is large and what was opened from it are left one step at a time', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await open(page);
  const file = await save(page, browser);
  await page.reload();
  const steps = async (where: Page) => {
    const large = where.locator('.db-large');
    const cell = (id: string) => widget(where, id).locator('tbody td').first();
    await toPage(where, 'Shop by shop');
    await cell('size-of-shops').dblclick();
    await large.locator('tbody tr', { hasText: 'Harbour' }).locator('td').first().click({
      button: 'right',
    });
    await item(where, 'Open Harbour').click();
    await expect(back(where)).toBeFocused();
    await cell('shop-months').dblclick();
    await expect(large).toBeVisible();
    return large;
  };
  for (const where of [page, file]) {
    const large = await steps(where);
    const button = large.getByRole('button', { name: 'Back', exact: true });
    // A press beside everything takes the keys from Back, and Escape still leaves.
    await large.locator('tbody td').first().click();
    await where.keyboard.press('Escape');
    await expect(large).toHaveCount(0);
    await expect(about(where)).toHaveText(/Harbour/);
    await back(where).click();
    await button.click();
    await expect(large).toHaveCount(0);
    await expect(where.locator('.db-about')).toHaveCount(0);

    // The browser goes the same way.
    await steps(where);
    await where.goBack();
    await expect(large).toHaveCount(0);
    await expect(about(where)).toHaveText(/Harbour/);
    await where.goBack();
    await expect(where.locator('.db-about')).toHaveCount(0);
    await expect(large).toBeVisible();
    await where.goBack();
    await expect(large).toHaveCount(0);
    await expect(widget(where, 'size-of-shops')).toBeVisible();
  }
});

test('the region of a shop stays behind, and another shop is not empty', async ({ page }) => {
  await open(page);
  const north = widget(page, 'region').getByRole('button', { name: 'North', exact: true });
  await north.click();
  await toPage(page, 'Shop by shop');
  await row(page, 'size-of-shops', 'Harbour').locator('td').first().click({ button: 'right' });
  await item(page, 'Open Harbour').click();
  await expect(about(page)).toHaveText(/Harbour/);
  await expect(page.getByRole('button', { name: /^Clear Region/ })).toHaveCount(0);
  await about(page).click();
  await page.locator('.db-choices').getByRole('button', { name: 'Station', exact: true }).click();
  await expect(big(page, 'shop-revenue')).toHaveText(/\$/);
});

test('a right-click in a group is about the widget under it', async ({ page }) => {
  await open(page, {
    widgets: {
      'shop-revenue': { ...ONE_WIDGETS['shop-revenue'], group: 'top' },
      'shop-margin': { ...ONE_WIDGETS['shop-margin'], group: 'top' },
    },
  });
  await toPage(page, 'One shop');
  await big(page, 'shop-margin').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /^Ungroup/ })).toBeVisible();
  await expect(item(page, 'Show rows')).toBeVisible();
  await item(page, 'Open large').click();
  await expect(page.locator('.db-large').getByRole('heading').first()).toHaveText('Margin');
});

test('the AI reads such a page with its first thing, and opens it as a reader does', async ({
  page,
}) => {
  await open(page);
  const read = await engine.call('read_numbers', { path: PATH, widgets: ['shop-revenue'] });
  await toPage(page, 'One shop');
  await expect(about(page)).toHaveText(/Airfield/);
  const [{ filteredBy, rows }] = read.numbers as [{ filteredBy: string[]; rows: number[][] }];
  expect(filteredBy).toEqual(['Shops[Shop] = Airfield']);
  const whole = rows[0]![0]!.toLocaleString('en-US', { maximumFractionDigits: 0 });
  expect(await number(page, 'shop-revenue')).toBe('$' + whole);
  const looked = await engine.call('look_at_page', {
    path: PATH,
    page: 'overview',
    steps: [
      { widget: 'shop', click: 'Shop' },
      { click: 'Station' },
      { key: 'Escape' },
      { click: 'Open Station' },
    ],
  });
  expect(looked.page).toEqual({ id: 'shop', title: 'One shop' });
  expect(JSON.stringify(looked.steps)).not.toContain('problem');
});
