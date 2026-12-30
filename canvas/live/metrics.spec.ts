// The list of metrics and fields on the page, and what is made with it: in the model file, and on the page.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { eachWithAnEngine, engine } from './started';
import { themed } from './themed';

eachWithAnEngine();

const PATH = 'shops.dash';
const model = () => readFileSync(join(engine.root, 'shops.model'), 'utf8');
const lineOf = (name: string) =>
  model()
    .split('\n')
    .find((one) => one.startsWith(`${name} = `));
const saved = () =>
  // A file that is just being saved stands beside the old one for a moment.
  readdirSync(join(engine.root, PATH, 'widgets'))
    .filter((file) => file.endsWith('.json'))
    .map((file) => JSON.parse(readFileSync(join(engine.root, PATH, 'widgets', file), 'utf8')));
const sentences = () => saved().map((one) => one.sentence ?? one.words);
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);
const list = (page: Page) => page.getByRole('navigation', { name: 'Metrics and fields' });
const metric = (page: Page, name: string) =>
  list(page).getByRole('region', { name: 'Metrics' }).getByRole('button', { name, exact: true });
const field = (page: Page, name: string) =>
  list(page)
    .getByRole('region', { name: 'Fields' })
    .getByRole('button', { name })
    .and(page.locator('.dm-item'));
const panel = (page: Page) => page.getByRole('region', { name: 'Metric', exact: true });
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
const redo = (page: Page) => page.getByRole('button', { name: 'Redo', exact: true });

/** To the data model, or back to the page. */
const inModel = (page: Page) =>
  page.getByRole('button', { name: 'Data model', exact: true }).click();

async function open(page: Page, more: string[] = [], title?: string) {
  writeFileSync(
    join(engine.root, 'sales.csv'),
    'Date,Shop,Revenue,Orders\n2026-05-01,Harbor,120,4\n2026-05-02,Station,80,1\n2026-05-03,Harbor,100,5\n',
  );
  await engine.call('draft_dashboard', {
    path: PATH,
    title: 'Shops',
    headline: 'We sold {revenue}.',
    model: [
      'table Sales from sales.csv date:Date',
      ...more,
      `revenue = SUM(Sales[Revenue]) "Revenue"${more.length ? ' currency' : ''}`,
      'orders = SUM(Sales[Orders]) "Orders"',
    ],
    questions: [
      { asks: 'How much did we sell?', metrics: ['revenue'] },
      { asks: 'Where?', metrics: ['revenue'], by: ['Sales[Shop]'], as: 'table', title },
    ],
  });
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(widget(page, 'revenue')).toContainText('300');
  await expect(metric(page, 'Revenue')).toBeVisible();
}

test('two metrics are combined from the menus, and what comes of it combined again', async ({
  page,
}) => {
  await open(page);
  await inModel(page);
  await metric(page, 'Revenue').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Combine with…' }).click();
  const form = page.getByRole('dialog', { name: 'Combine metrics' });
  await form.getByRole('button', { name: 'Second: Choose' }).click();
  await page
    .getByRole('dialog', { name: 'Second' })
    .getByRole('button', { name: 'Orders', exact: true })
    .first()
    .click();
  await expect(form).toContainText('30');
  await form.getByRole('button', { name: 'Make metric' }).click();
  await expect(panel(page)).toBeVisible();
  await expect
    .poll(() => lineOf('revenue_orders'))
    .toContain('= revenue / orders "Revenue / orders"');
  const from = panel(page).getByRole('group', { name: 'Built from' });
  await expect(from.getByRole('button')).toHaveText(['Revenue', 'Orders']);

  await panel(page).getByRole('button', { name: 'Combine with another' }).click();
  await form.getByRole('button', { name: 'What to do' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Times' }).click();
  await form.getByRole('button', { name: 'Second: Choose' }).click();
  await page
    .getByRole('dialog', { name: 'Second' })
    .getByRole('button', { name: 'Orders', exact: true })
    .first()
    .click();
  await expect(form).toContainText('300');
  await form.getByRole('button', { name: 'Make metric' }).click();
  await expect.poll(() => model()).toContain('= revenue_orders * orders');
  // Its name has the keys, to be typed over.
  await expect(panel(page).getByRole('textbox', { name: 'Name of the metric' })).toBeFocused();

  // Each says where it goes, and on which widgets it stands.
  await metric(page, 'Revenue').click();
  const used = panel(page).getByRole('group', { name: 'Used in' });
  await expect(used.getByRole('button')).toHaveCount(5);
  await metric(page, 'Orders').click({ button: 'right' });
  await expect(
    page.getByRole('menuitem', { name: 'Delete (other metrics use it)' }),
  ).toBeDisabled();
  await page.keyboard.press('Escape');
  await undo(page).click();
  await undo(page).click();
  await expect(metric(page, 'Revenue / orders')).toHaveCount(0);
  await expect.poll(() => lineOf('revenue_orders')).toBeUndefined();
  await redo(page).click();
  await expect(metric(page, 'Revenue / orders')).toBeVisible();
});

test('a new name for a metric goes into what widgets say, and undo takes it back', async ({
  page,
}) => {
  await open(page);
  await inModel(page);
  await metric(page, 'Revenue').click();
  const name = panel(page).getByRole('textbox', { name: 'Name of the metric' });
  await name.fill('Sales');
  await name.press('Enter');
  await expect(metric(page, 'Sales')).toBeVisible();
  await inModel(page);
  await expect(widget(page, 'revenue')).toContainText('300');
  await expect(page.getByText('We sold 300.')).toBeVisible();
  await expect.poll(() => sentences().filter((one) => one.includes('Show Sales')).length).toBe(2);
  await inModel(page);
  await metric(page, 'Sales').click();
  const line = panel(page).getByRole('textbox', { name: 'The metric as a line' });
  await line.fill('turnover = SUM(Sales[Revenue]) * 2 "Turnover"');
  await line.press('Enter');
  await expect(metric(page, 'Turnover')).toBeVisible();
  await inModel(page);
  await expect(widget(page, 'revenue')).toContainText('600');
  await expect(page.getByText('We sold 600.')).toBeVisible();
  await expect.poll(() => sentences().some((one) => one.includes('{turnover}'))).toBe(true);
  await undo(page).click();
  await undo(page).click();
  await expect(widget(page, 'revenue')).toContainText('300');
  await expect.poll(() => lineOf('revenue')).toBe('revenue = SUM(Sales[Revenue]) "Revenue"');
  await expect.poll(() => sentences().some((one) => one.includes('{revenue}'))).toBe(true);
});

test('undo of a metric that somebody else changed since leaves it, and says so', async ({
  page,
}) => {
  await open(page);
  await inModel(page);
  await metric(page, 'Orders').click();
  const line = panel(page).getByRole('textbox', { name: 'The metric as a line' });
  await line.fill('orders = SUM(Sales[Orders]) * 2 "Orders"');
  await line.press('Enter');
  await expect.poll(() => lineOf('orders')).toContain('* 2');
  writeFileSync(join(engine.root, 'shops.model'), model().replace('* 2', '* 3'));
  await undo(page).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Someone changed this metric' }),
  ).toBeVisible();
  expect(lineOf('orders')).toContain('* 3');
  await expect(undo(page)).toBeDisabled();
});

test('metrics and fields are dragged onto the page, and into a widget', async ({ page }) => {
  await open(page);
  const board = page.locator('.db-board');
  const before = saved().length;
  const box = (await page.locator('.db-main').boundingBox())!;
  await metric(page, 'Orders').dragTo(page.locator('.db-main'), {
    targetPosition: { x: box.width - 60, y: box.height - 40 },
  });
  const made = board.locator(':scope > [data-widget]', { hasText: 'Orders' }).last();
  await expect(made).toContainText('10');
  await expect.poll(() => saved().length).toBe(before + 1);
  await metric(page, 'Orders').dragTo(widget(page, 'revenue-by-shop'));
  await expect
    .poll(sentences)
    .toContain('Show Revenue (largest first) and Orders by Shop as a table');
  await field(page, 'Shop').dragTo(made);
  await expect.poll(() => sentences().some((one) => /Show Orders by Shop/.test(one))).toBe(true);

  // At the edge of a chart, a field makes one small chart for each of its values.
  const picture = made.locator('.dc-chart-picture');
  await expect(picture).toHaveCount(1);
  const wide = (await made.boundingBox())!.width;
  await field(page, 'Date').dragTo(made, { targetPosition: { x: wide - 12, y: 40 } });
  await expect
    .poll(() => sentences().some((one) => /Show Orders by Shop.*, one for each /.test(one)))
    .toBe(true);
  await expect.poll(() => picture.count()).toBeGreaterThan(1);
});

test('Insert and the keys place them too, without a drag', async ({ page }) => {
  await open(page);
  const before = saved().length;
  await page.getByRole('button', { name: 'Insert', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Metric or field…' }).focus();
  await page.keyboard.press('Enter');
  const finder = page.getByRole('dialog', { name: 'Metric or field' });
  await expect(finder).toBeVisible();
  await finder.getByRole('button', { name: 'Orders', exact: true }).first().press('Enter');
  await expect.poll(sentences).toContain('Show Orders as a big number');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Add Shop');
  await page.keyboard.press('Enter');
  await expect.poll(() => saved().length).toBe(before + 2);
  await metric(page, 'Orders').focus();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Add to the page' }).press('Enter');
  await expect.poll(() => saved().length).toBe(before + 3);
});

for (const scheme of ['light', 'dark'] as const)
  test(`the list and the panel can be read and reached, ${scheme}`, async ({ page }) => {
    await themed(page, scheme);
    await open(page);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await inModel(page);
    await metric(page, 'Revenue').click();
    await expect(panel(page)).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.getByRole('button', { name: 'Combine with another' }).click();
    expect((await new AxeBuilder({ page }).include('.dm-panel').analyze()).violations).toEqual([]);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${scheme}.png` });
  });

test('in a narrow window the list opens with the pages', async ({ page }) => {
  await open(page);
  await page.setViewportSize({ width: 700, height: 800 });
  await inModel(page);
  await page.getByRole('button', { name: 'Pages', exact: true }).click();
  await metric(page, 'Orders').click();
  await expect(panel(page)).toBeVisible();
  await expect(list(page)).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.closest('#db-details')?.id))
    .toBe('db-details');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/narrow.png` });
});

test('amounts have the sign of the currency that the model names', async ({ page }) => {
  await open(page, ['currency EUR']);
  await expect(widget(page, 'revenue')).toContainText('€300');
  await expect(page.locator('[data-widget] table')).toContainText('€220');
  await inModel(page);
  await metric(page, 'Revenue').click();
  await expect(panel(page)).toContainText('€300');
});

test('a title of the AI goes when the widget is about something else, and one of a person stays', async ({
  page,
}) => {
  await open(page, [], 'Which shop leads');
  const table = page.locator('[data-widget]').filter({ has: page.locator('table') });
  const change = async (from: string, to: string) => {
    await table.getByRole('heading').click();
    await page.getByRole('button', { name: new RegExp(`^Change ${from}`) }).click();
    await page.getByRole('menuitemcheckbox', { name: to, exact: true }).click();
  };
  await expect(table.getByRole('heading')).toHaveText('Which shop leads');
  await change('Revenue', 'Largest first');
  await expect(table.getByRole('heading')).toHaveText('Which shop leads');
  await change('Revenue', 'Orders');
  await expect(table.getByRole('heading')).toHaveText('Orders by Shop');
  await undo(page).click();
  await expect(table.getByRole('heading')).toHaveText('Which shop leads');
  await table.getByRole('heading').click();
  await page.keyboard.press('F2');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Mine');
  await page.keyboard.press('Escape');
  await change('Revenue', 'Orders');
  await expect(table).toContainText('Orders');
  await expect(table.getByRole('heading')).toHaveText('Mine');
});

test('a metric is made of another one, worked out for each shop', async ({ page }) => {
  await open(page);
  await inModel(page);
  await metric(page, 'Orders').click();
  await panel(page).getByRole('button', { name: 'Combine with another' }).click();
  const form = page.getByRole('dialog', { name: 'Combine metrics' });
  await form.getByRole('button', { name: 'What to do' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Average per' }).click();
  await form.getByRole('button', { name: 'For each of what: Choose' }).click();
  await page
    .getByRole('dialog', { name: 'For each of what' })
    .getByRole('button', { name: 'Shop', exact: true })
    .first()
    .click();
  await expect(form).toContainText('Average orders per shop');
  await form.getByRole('button', { name: 'Make metric' }).click();
  await expect.poll(() => model()).toMatch(/= AVERAGE\(orders BY \w+\[Shop\]\)/);
  await expect(panel(page)).toContainText('5');
});

test('a number of a widget is worked out for each shop from its menu', async ({ page }) => {
  await open(page);
  await widget(page, 'revenue').click();
  const part = page.locator('.db-sentence');
  await page.getByRole('button', { name: /^Change Revenue/ }).click();
  await page.getByRole('menuitem', { name: 'Average per' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Shop', exact: true }).first().click();
  await expect(part).toContainText('Revenue (average per Shop)');
  await expect(widget(page, 'revenue')).not.toContainText('300');
  await page.getByRole('button', { name: /^Change Revenue/ }).click();
  await page.getByRole('menuitem', { name: 'Average per' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Largest per' }).click();
  await expect(part).toContainText('Revenue (largest per Shop)');
  await expect(widget(page, 'revenue')).toContainText('220');
});
