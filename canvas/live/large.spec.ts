// One widget as large as the page, in the canvas and in a saved file.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { writeShops } from './harbour';
import { eachWithAnEngine, engine } from './started';
import { themed } from './themed';

eachWithAnEngine();

const PATH = 'reports/shops.dash';
const large = (page: Page) => page.locator('.db-large');
const onPage = (page: Page, id: string) => page.locator(`.db-beneath [data-widget="${id}"]`);
const back = (page: Page) => large(page).getByRole('button', { name: 'Back', exact: true });

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

async function open(page: Page) {
  writeShops(engine.root, PATH);
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(onPage(page, 'revenue').locator('.db-big')).toHaveText(/\$/);
}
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

test('a double-click opens a widget large, and Back, Escape and picks work', async ({ page }) => {
  await open(page);
  const small = await onPage(page, 'regions').boundingBox();
  await onPage(page, 'regions').locator('tbody td').first().dblclick();
  await expect(back(page)).toBeFocused();
  expect((await large(page).boundingBox())!.width).toBeGreaterThan(small!.width);
  await expect(large(page)).toContainText('SUM(');
  await picture(page, 'canvas-table');
  await axe(page);

  // A pick counts on the page too, and Escape takes it back before it leaves.
  const all = await onPage(page, 'revenue').locator('.db-big').textContent();
  await large(page).getByRole('button', { name: 'North', exact: true }).last().click();
  await expect(onPage(page, 'revenue').locator('.db-big')).not.toHaveText(all!);
  await page.keyboard.press('Escape');
  await expect(onPage(page, 'revenue').locator('.db-big')).toHaveText(all!);
  await expect(large(page)).toBeVisible();
  await back(page).focus();
  await page.keyboard.press('Escape');
  await expect(large(page)).toHaveCount(0);
  await expect(onPage(page, 'regions')).toBeFocused();
});

test('a number shows its rows, and nothing behind it can be changed by a key', async ({ page }) => {
  await open(page);
  await onPage(page, 'revenue').locator('.db-big').click();
  await page.getByRole('toolbar').getByRole('button', { name: 'Open large' }).click();
  await expect(large(page).locator('.db-large-rows tbody tr').first()).toBeVisible();
  await expect(page.getByRole('toolbar')).toHaveCount(0);
  await picture(page, 'canvas-number');
  // A filter of the page works here.
  const all = await large(page).locator('.db-big').textContent();
  await large(page).locator('.db-large-control').getByRole('button', { name: 'East' }).click();
  await expect(large(page).locator('.db-big')).not.toHaveText(all!);
  await back(page).focus();
  for (const key of ['Delete', 'ArrowRight', 'Control+x', 'F2']) await page.keyboard.press(key);
  await large(page).locator('.db-big').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Show rows' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await back(page).click();
  await expect(onPage(page, 'revenue')).toBeVisible();
  await expect(page.locator('.db-writing')).toHaveCount(0);
});

test('a title is still changed by a double-click, and a filter does not open', async ({ page }) => {
  await open(page);
  await onPage(page, 'revenue').getByRole('heading').dblclick();
  await expect(page.locator('.db-writing')).toBeFocused();
  await expect(large(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await onPage(page, 'region').click();
  await expect(page.getByRole('button', { name: 'Open large' })).toHaveCount(0);
});

test('a saved file does the same, with the way back of the browser', async ({ page, browser }) => {
  await open(page);
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: 'HTML file' }).click();
  const saving = page.getByRole('dialog', { name: 'Save as an HTML file' });
  await expect(saving.getByRole('status')).toContainText('It opens in any browser', {
    timeout: 20_000,
  });
  await saving.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'The HTML file is ready.' })).toBeVisible();
  const file = await (await browser.newContext()).newPage();
  file.on('pageerror', (error) => problems.push(String(error)));
  await file.goto(pathToFileURL(join(engine.root, 'build/reports/shops.html')).href);
  const shown = (await onPage(file, 'revenue').locator('.db-big').textContent())!;

  await onPage(file, 'revenue').locator('.db-big').dblclick();
  await expect(large(file).locator('.db-big')).toHaveText(shown);
  // The file has no rows and no formulas.
  await expect(large(file).locator('.db-large-rows, .db-large-formulas')).toHaveCount(0);
  await picture(file, 'file-number');
  await axe(file);
  await file.reload();
  await expect(large(file).locator('.db-big')).toHaveText(shown);
  await file.goBack();
  await expect(large(file)).toHaveCount(0);

  await onPage(file, 'regions').hover();
  await picture(file, 'file-page');
  await onPage(file, 'regions').getByRole('button', { name: 'Open large' }).click();
  await large(file).getByRole('button', { name: 'North', exact: true }).last().click();
  await expect(onPage(file, 'revenue').locator('.db-big')).not.toHaveText(shown);
  await picture(file, 'file-table');
  await back(file).click();
  await expect(large(file)).toHaveCount(0);
  await expect(onPage(file, 'regions').getByRole('button', { name: 'Open large' })).toBeFocused();
  await expect(onPage(file, 'revenue').locator('.db-big')).not.toHaveText(shown);
});
