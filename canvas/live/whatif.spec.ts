// Asking what if on the page: an input that readers move, the scenarios of it, and finding where it reaches a target.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { eachWithAnEngine, engine } from './started';
import { themed } from './themed';

eachWithAnEngine();

const PATH = 'shops.dash';
const model = () => readFileSync(join(engine.root, 'shops.model'), 'utf8');
const sentences = () =>
  readdirSync(join(engine.root, PATH, 'widgets'))
    .filter((file) => file.endsWith('.json'))
    .map(
      (file) => JSON.parse(readFileSync(join(engine.root, PATH, 'widgets', file), 'utf8')).sentence,
    );
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);
const whatIf = (page: Page) => page.getByRole('region', { name: 'What if' });
const slider = (page: Page) => page.getByRole('slider', { name: 'Price rise' });
const planned = (page: Page) => page.locator('[data-is="number"]', { hasText: 'Planned' });

const INPUTS = [
  'input price_rise = 0 from -0.2 to 0.2 step 0.01 "Price rise" percent',
  'input fee = 10 from 0 to 50 step 5 "Fee"',
  'scenario "Bold" price_rise 0.1, fee 20',
  'planned = revenue * (1 + price_rise) - fee "Planned"',
];

/** To the data model, or back to the page. */
const inModel = (page: Page) =>
  page.getByRole('button', { name: 'Data model', exact: true }).click();

async function open(page: Page, lines: string[] = []) {
  writeFileSync(
    join(engine.root, 'sales.csv'),
    'Date,Shop,Revenue\n2026-05-01,Harbor,120\n2026-05-02,Station,80\n2026-05-03,Harbor,100\n',
  );
  const has = lines.length > 0;
  await engine.call('draft_dashboard', {
    path: PATH,
    title: 'Shops',
    headline: 'We sold {revenue}.',
    model: [
      'table Sales from sales.csv date:Date',
      'revenue = SUM(Sales[Revenue]) "Revenue"',
      ...lines,
    ],
    questions: [
      { asks: 'How much did we sell?', metrics: ['revenue'] },
      ...(has ? [{ asks: 'What if?', metrics: ['planned'] }] : []),
      { asks: 'Where?', metrics: [has ? 'planned' : 'revenue'], by: ['Sales[Shop]'], as: 'table' },
    ],
  });
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(widget(page, 'revenue')).toContainText('300');
}

const place = async (page: Page, title: string) => {
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Metric or field…' }).click();
  const all = page.getByRole('dialog', { name: 'Metric or field' });
  await all.getByRole('button', { name: title, exact: true }).click();
};

test('somebody makes an input, uses it in a metric, and moves it on the page', async ({ page }) => {
  await open(page);
  await inModel(page);
  await whatIf(page).getByRole('button', { name: 'New input or scenario' }).click();
  await page.getByRole('menuitem', { name: 'New input' }).click();
  const name = page.getByRole('textbox', { name: 'Name of the input' });
  await expect(name).toBeFocused();
  await page.keyboard.type('Price rise');
  await page.keyboard.press('Enter');
  await expect.poll(model).toContain('"Price rise" percent');
  await page.getByRole('textbox', { name: 'Highest' }).fill('50%');
  await page.keyboard.press('Enter');
  await expect.poll(model).toContain('to 0.5 step 0.01');
  await page.getByRole('button', { name: 'Use it in a metric' }).click();
  await page.getByRole('button', { name: 'Revenue', exact: true }).last().click();
  await expect.poll(model).toContain('revenue * (1 + price_rise)');
  await inModel(page);
  await place(page, 'Revenue with price rise');
  await place(page, 'Price rise');
  await expect.poll(sentences).toContain('Set Price rise as a slider');
  await slider(page).focus();
  for (let i = 0; i < 10; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-is="number"]', { hasText: 'with price rise' })).toContainText(
    '330',
  );
});

test('where the inputs are is kept as a scenario, and scenarios stand side by side', async ({
  page,
}) => {
  await open(page, INPUTS);
  await expect(planned(page)).toContainText('290');
  await place(page, 'Scenarios side by side');
  const table = page.getByRole('table').last();
  await expect(table.getByRole('row', { name: /^Bold/ })).toContainText('310');
  await slider(page).focus();
  await page.keyboard.press('End');
  await expect(planned(page)).toContainText('350');
  for (const colorScheme of ['light', 'dark'] as const) {
    await themed(page, colorScheme);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
  await expect(table.getByRole('row', { name: /^Yours/ })).toContainText('350');
  await expect(table.getByRole('row', { name: /^Base/ })).toContainText('290');
  await page.getByRole('button', { name: 'Save as scenario' }).click();
  await expect.poll(model).toContain('scenario "Scenario 1" price_rise 0.2');
  await expect(page.getByRole('textbox', { name: 'Name of the scenario' })).toBeFocused();
  await page.keyboard.type('Brave');
  await page.keyboard.press('Enter');
  await expect.poll(model).toContain('scenario "Brave" price_rise 0.2');
  await expect(table.getByRole('row', { name: /^Brave/ })).toContainText('350');
  // One of them for the whole page.
  await place(page, 'Choice of a scenario');
  await page
    .locator('[data-is="filter"]')
    .getByRole('button', { name: /^Scenario/ })
    .click();
  await page.getByRole('radio', { name: 'Bold' }).click();
  await expect(planned(page)).toContainText('310');
  await expect(slider(page)).toHaveValue('0.1');
  await page.keyboard.press('Escape');
  // One that is picked in the table shows in the menu too.
  await table.getByRole('button', { name: 'Brave' }).click();
  const menu = page.locator('[data-is="filter"]').last();
  await expect(menu).toContainText('Brave');
  await expect(planned(page)).toContainText('350');
  await menu.getByRole('button', { name: /^Scenario/ }).click();
  await page.getByRole('radio', { name: 'Base' }).click();
  await expect(planned(page)).toContainText('290');
  await expect(menu).toContainText('Base');
});

test('an input goes to where a number reaches a target, or says that it cannot', async ({
  page,
}) => {
  await open(page, INPUTS);
  await page.getByRole('button', { name: 'Reach a target' }).first().click();
  const target = page.getByRole('textbox', { name: 'Target for Planned' });
  await target.fill('320');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'gives' })).toHaveText(
    'Price rise at 10% gives 320.',
  );
  await expect(planned(page)).toContainText('320');
  await target.fill('1000');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'cannot' })).toBeVisible();
});

test('a saved file moves inputs without the rows, and says where it needs them', async ({
  page,
  browser,
}) => {
  await open(page, [
    ...INPUTS,
    'input least = 90 from 0 to 200 step 10 "Least"',
    'large = COUNT(Sales WHERE Sales[Revenue] >= least) "Large days"',
    'input extra = 0 from 0 to 5 step 1 "Extra"',
    'topped = SUM(Sales[Revenue] + extra) "Topped up"',
  ]);
  await engine.call('add_widgets', {
    path: PATH,
    page: 'overview',
    reason: 'x',
    widgets: [
      { type: 'data', sentence: 'Show Planned by Scenario as a table' },
      { type: 'data', sentence: 'Show Large days as a big number' },
      { type: 'data', sentence: 'Show Topped up as a big number' },
      { type: 'filter', sentence: 'Set Least as a number box' },
      { type: 'filter', sentence: 'Set Extra as a slider' },
    ],
  });
  await expect(page.locator('[data-is="number"]', { hasText: 'Topped up' })).toContainText('300');
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: 'HTML file' }).click();
  const saving = page.getByRole('dialog', { name: 'Save as an HTML file' });
  await expect(saving.getByRole('status')).toContainText('It opens in any browser');
  const saved = page.waitForEvent('download');
  await saving.getByRole('button', { name: 'Save' }).click();
  const path = await (await saved).path();
  const text = readFileSync(path, 'utf8');
  writeFileSync(join(engine.root, 'saved.html'), text);
  const file = await (await browser.newContext()).newPage();
  await file.goto(pathToFileURL(join(engine.root, 'saved.html')).href);

  await expect(planned(file)).toContainText('290');
  await slider(file).focus();
  await file.keyboard.press('End');
  await expect(planned(file)).toContainText('350');
  const table = file.getByRole('table').last();
  await expect(table.getByRole('row', { name: /^Yours/ })).toContainText('350');
  await expect(table.getByRole('row', { name: /^Bold/ })).toContainText('310');
  // Nothing in a saved file is saved again.
  await expect(file.getByRole('button', { name: 'Save as scenario' })).toHaveCount(0);

  const large = file.locator('[data-is="number"]', { hasText: 'Large days' });
  await expect(large).toContainText('2');
  await file.getByRole('textbox', { name: /^Least/ }).fill('80');
  await file.keyboard.press('Enter');
  await expect(large).toContainText('3');

  const topped = file.locator('[data-is]', { hasText: 'Topped up' }).last();
  await file.getByRole('slider', { name: 'Extra' }).focus();
  await file.keyboard.press('ArrowRight');
  await expect(topped).toContainText('moving Extra needs the rows');

  await file.getByRole('button', { name: 'Reach a target' }).first().click();
  await file.getByRole('textbox', { name: 'Target for Planned' }).fill('320');
  await file.keyboard.press('Enter');
  await expect(file.getByRole('status').filter({ hasText: 'gives' })).toHaveText(
    'Price rise at 10% gives 320.',
  );
});

test('the AI sees a slider and moves it', async ({ page }) => {
  await open(page, INPUTS);
  const seen = await engine.call('look_at_page', {
    path: PATH,
    steps: [{ widget: 'set-price-rise', type: '20%', key: 'Enter' }],
  });
  expect(JSON.stringify(seen.steps)).toContain('350');
  expect(seen.problems ?? []).toEqual([]);
});
