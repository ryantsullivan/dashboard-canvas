import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { eachWithAnEngine, engine, startAgain } from './started';

eachWithAnEngine();

const titleOnDisk = () =>
  JSON.parse(readFileSync(join(engine.root, SHOPS.path, 'dashboard.json'), 'utf8')).title;
const title = (page: Page) => page.getByRole('textbox', { name: 'Dashboard title' });
const bar = (page: Page) => page.locator('.dc-topbar');

const SHOPS = { path: 'reports/shops.dash', title: 'Harbour shops' };

test('a new dashboard opens in the shared frame, in both themes', async ({ page }) => {
  const { canvas } = await engine.call('new_dashboard', SHOPS);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto(canvas);
    await expect(page.getByRole('heading', { name: 'Harbour shops' })).toBeVisible();
    await expect(page).toHaveTitle('Harbour shops');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
});

test('the page of all files lists it, and leads back', async ({ page }) => {
  const { canvas } = await engine.call('new_dashboard', SHOPS);
  await page.goto(canvas);
  await page.getByRole('link', { name: 'All files' }).click();
  await page
    .getByRole('link', { name: /Harbour shops/ })
    .first()
    .click();
  await expect(page).toHaveURL(/dashboard=reports/);
  await expect(page).toHaveTitle('Harbour shops');
});

test('a dashboard never takes the place of another', async () => {
  await engine.call('new_dashboard', SHOPS);
  await expect(engine.call('new_dashboard', { ...SHOPS, title: 'Other' })).rejects.toThrow(
    /already there/,
  );
  await expect(engine.call('new_dashboard', { path: '../x.dash', title: 'x' })).rejects.toThrow();
  const kept = readFileSync(join(engine.root, SHOPS.path, 'dashboard.json'), 'utf8');
  expect(JSON.parse(kept).title).toBe(SHOPS.title);
});

test('a new name is saved in the file, undone by a key, and seen by the other page', async ({
  page,
  context,
}) => {
  const { canvas } = await engine.call('new_dashboard', SHOPS);
  await page.goto(canvas);
  await title(page).fill('Harbour shops 2026');
  await page.keyboard.press('Enter');
  await expect.poll(titleOnDisk).toBe('Harbour shops 2026');
  await expect(bar(page)).toContainText('Saved');
  const other = await context.newPage();
  await other.goto(canvas);
  await expect(title(other)).toHaveValue('Harbour shops 2026');
  await page.keyboard.press('Control+z');
  await expect(title(other)).toHaveValue(SHOPS.title);
  await expect.poll(titleOnDisk).toBe(SHOPS.title);
});

test('what is done while the engine is away is saved once it is back', async ({ page }) => {
  const { canvas } = await engine.call('new_dashboard', SHOPS);
  await page.goto(canvas);
  await expect(bar(page)).toContainText('Saved');
  await engine.stop();
  await expect(page.getByText(/The canvas has stopped/)).toBeVisible();
  await title(page).fill('Named while away');
  await page.keyboard.press('Enter');
  startAgain(canvas);
  await expect(page.getByText(/The canvas has stopped/)).toBeHidden({ timeout: 15_000 });
  await expect(title(page)).toHaveValue('Named while away');
  await expect.poll(titleOnDisk).toBe('Named while away');
});

test('a link to nothing says so, and opens once the dashboard is there', async ({ page }) => {
  const { canvas } = await engine.call('new_dashboard', SHOPS);
  await page.goto(canvas.replace('shops.dash', 'later.dash'));
  await expect(page.getByRole('heading', { name: 'This dashboard is not here.' })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await engine.call('new_dashboard', { path: 'reports/later.dash', title: 'Later' });
  await expect(title(page)).toHaveValue('Later', { timeout: 10_000 });
});

test('a damaged dashboard says why it does not open', async ({ page }) => {
  const { canvas } = await engine.call('new_dashboard', SHOPS);
  mkdirSync(join(engine.root, 'reports/hurt.dash'));
  writeFileSync(join(engine.root, 'reports/hurt.dash/dashboard.json'), '{ "title": ');
  await page.goto(canvas.replace('shops.dash', 'hurt.dash'));
  await expect(
    page.getByRole('heading', { name: 'This dashboard cannot be opened.' }),
  ).toBeVisible();
});

test('two people see the same pages and comments', async ({ page, browser }) => {
  // The engine carries pages and comments between people already. It says so once it saves them too.
  const other = await (await browser.newContext()).newPage();
  for (const one of [page, other])
    await one.route('**/api/dashboard/describe?*', (route) =>
      route.fulfill({ json: { title: SHOPS.title, drafts: [], person: 'Ada' } }),
    );
  const { canvas } = await engine.call('new_dashboard', SHOPS);
  await Promise.all([page.goto(canvas), other.goto(canvas)]);
  const names = (on: Page) =>
    on.getByRole('navigation', { name: 'Pages' }).locator('.db-page-open');
  await expect(bar(page)).toContainText('Saved');
  const first = await names(page).allTextContents();
  for (const name of ['Costs', 'Shops']) {
    await page.getByRole('button', { name: 'New page' }).click();
    await page.getByRole('textbox', { name: 'Name of the page' }).fill(name);
    await page.keyboard.press('Enter');
  }
  await expect(names(other)).toHaveText([...first, 'Costs', 'Shops']);
  await names(other).last().click();
  await other.keyboard.press('Alt+ArrowUp');
  await expect(names(page)).toHaveText([...first, 'Shops', 'Costs']);

  await page.keyboard.press('Alt+m');
  await page.getByRole('textbox', { name: 'Comment on Shops' }).fill('Which ones are open?');
  await page.keyboard.press('Control+Enter');
  await other.getByRole('button', { name: /^Review 1/ }).click();
  const thread = other.getByRole('region', { name: 'Suggestions and comments' });
  await expect(thread.getByText('Which ones are open?')).toBeVisible();
  await expect(thread.getByText('Ada')).toBeVisible();
  await other.getByRole('button', { name: 'Resolve' }).click();
  await expect(page.getByRole('button', { name: /^Review 1/ })).toHaveCount(0);
});
