// Data from the page: files and live workbooks that become a model, what a year and a week are, and marking a metric
// as verified.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { writeShops } from './harbour';
import { eachWithAnEngine, engine } from './started';

eachWithAnEngine();

const file = (name: string) => readFileSync(join(engine.root, name), 'utf8');
const write = (name: string, text: string) => writeFileSync(join(engine.root, name), text);
const lines = (name = 'shops.model') => file(name).split('\n').filter(Boolean);
const list = (page: Page) => page.getByRole('navigation', { name: 'Metrics and fields' });
const metric = (page: Page, name: string) =>
  list(page).getByRole('region', { name: 'Metrics' }).getByRole('button', { name, exact: true });
const field = (page: Page, name: string | RegExp) =>
  list(page).getByRole('region', { name: 'Fields' }).getByRole('button', { name });
const panel = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
const redo = (page: Page) => page.getByRole('button', { name: 'Redo', exact: true });
/** To the data model, or back to the page. */
const inModel = (page: Page) =>
  page.getByRole('button', { name: 'Data model', exact: true }).click();
const card = (page: Page, name: string) => panel(page, name).locator('.dm-table-name');
const settings = (page: Page) => page.getByRole('button', { name: 'Calendar and money' });
const addFile = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Add a file' }).click();
  await pick(page, name).click();
};
/** Makes a metric of a field that is pressed in the list. */
const measure = async (page: Page, name: string) => {
  await field(page, name).click();
  await panel(page, 'Field').getByRole('button', { name: 'New metric' }).click();
};
const pick = (page: Page, name: string) =>
  page.getByRole('dialog', { name: 'Files' }).getByRole('button', { name, exact: true });

function files() {
  write(
    'sales.csv',
    'Date,Shop,Revenue\n2026-01-04,Harbor,120\n2026-02-02,Station,80\n2026-05-03,Harbor,100\n',
  );
  mkdirSync(join(engine.root, 'plan.sheet/publish'), { recursive: true });
  write('plan.sheet/workbook.json', '{}');
  publish('North');
  mkdirSync(join(engine.root, 'costs.sheet'));
  write('costs.sheet/workbook.json', '{}');
}
const publish = (region: string) =>
  write(
    'plan.sheet/publish/shops.json',
    JSON.stringify({
      format: 'sheet-range.v1',
      name: 'shops',
      columns: [
        { name: 'Shop', type: 'text' },
        { name: 'Region', type: 'text' },
        { name: 'Target', type: 'number' },
      ],
      rows: [
        ['Harbor', region, 200],
        ['Station', 'South', 100],
      ],
    }),
  );

async function empty(page: Page) {
  files();
  mkdirSync(join(engine.root, 'shops.dash/pages'), { recursive: true });
  write('shops.dash/dashboard.json', JSON.stringify({ format: 'dashboard.v0', title: 'Shops' }));
  write('shops.dash/pages/first.json', JSON.stringify({ title: 'First', order: 1 }));
  const { canvas } = await engine.call('open_dashboard', { path: 'shops.dash' });
  await page.goto(canvas);
}

async function withData(page: Page) {
  await empty(page);
  await page.locator('.dc-first-steps').getByRole('button', { name: 'Add data' }).click();
  await pick(page, 'sales.csv').click();
  await measure(page, 'Revenue');
  await expect(metric(page, 'Revenue')).toBeVisible();
}

test('files and a live workbook become the first model, from the page alone', async ({ page }) => {
  await empty(page);
  await page.getByRole('button', { name: 'Add data' }).first().click();
  await expect(pick(page, 'costs.sheet: Nothing published yet')).toBeDisabled();
  await pick(page, 'sales.csv').click();
  await expect(field(page, 'Revenue')).toBeVisible();
  expect(lines()).toEqual(['model 1', 'table Sales from sales.csv']);
  expect(JSON.parse(file('shops.dash/dashboard.json')).model).toBe('shops.model');

  await page.getByRole('button', { name: 'Add a file' }).click();
  await expect(pick(page, 'sales.csv')).toHaveCount(0);
  await pick(page, 'shops').click();
  await expect(page.locator('.dm-table-name')).toHaveText(['Sales', 'Shops']);
  await expect(page.locator('.dm-joint')).toHaveAccessibleName(/^Sales to Shops/);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // A number by a field of the workbook, over the link that was found.
  await measure(page, 'Revenue');
  await expect(metric(page, 'Revenue')).toBeVisible();
  await inModel(page);
  await metric(page, 'Revenue').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add to the page' }).click();
  await list(page).getByRole('button', { name: 'Shops', exact: true }).click();
  await field(page, 'Region').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add to the page' }).click();
  const table = page.locator('.db-board [data-widget]').filter({ hasText: 'Region' });
  await expect(table).toContainText('North');
  await expect(table).toContainText('220');
  // What the workbook publishes next shows by itself.
  publish('West');
  await expect(table).toContainText('West', { timeout: 15_000 });
});

test('undo takes a file back, and one that is in use is not removed', async ({ page }) => {
  await withData(page);
  const remove = panel(page, 'Table').getByRole('button', { name: 'Remove from the data' });
  await card(page, 'Sales').click();
  await remove.click();
  await expect(
    page.getByRole('status').filter({
      hasText: 'A widget or a metric still uses this data. Change that first.',
    }),
  ).toBeVisible();
  await addFile(page, 'shops');
  // Nothing needs it, so it goes with its link.
  await card(page, 'Shops').click();
  await remove.click();
  await expect.poll(() => lines().length).toBe(3);
  await expect(card(page, 'Shops')).toHaveCount(0);
  await undo(page).click();
  await expect(card(page, 'Shops')).toBeVisible();
  await expect(page.locator('.dm-joint')).toHaveCount(1);
  await expect(list(page).getByRole('button', { name: 'Shops', exact: true })).toBeVisible();
  await undo(page).click();
  await expect(card(page, 'Shops')).toHaveCount(0);
  await undo(page).click();
  await undo(page).click();
  await expect(page.getByRole('button', { name: 'Add data' }).first()).toBeVisible();
  await redo(page).click();
  await expect(field(page, 'Revenue')).toBeVisible();
});

test('two files are linked and unlinked with the keys alone', async ({ page }) => {
  await withData(page);
  write('places.csv', 'Place,City\nHarbor,Lund\nStation,Ystad\n');
  await addFile(page, 'places.csv');
  await expect(card(page, 'Places')).toBeVisible();
  await card(page, 'Sales').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('[data-field="Sales[Shop]"]')).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Link to another table…' }).press('Enter');
  await page
    .getByRole('dialog', { name: 'The same field elsewhere' })
    .getByRole('button', { name: 'Place', exact: true })
    .press('Enter');
  await expect.poll(() => lines()).toContain('link Sales[Shop] -> Places[Place]');
  const joint = page.locator('.dm-joint');
  await expect(joint).toHaveAccessibleName(/^Sales to Places: Shop in Sales is Place in Places/);
  await joint.focus();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Remove the link' }).press('Enter');
  await expect.poll(() => lines()).not.toContain('link Sales[Shop] -> Places[Place]');
});

test('the year, the week and the currency are set in menus', async ({ page }) => {
  await withData(page);
  await settings(page).click();
  const data = panel(page, 'Data');
  await expect(data.getByLabel('Named by')).toHaveCount(0);
  await data.getByLabel('Year from').selectOption('February');
  await expect.poll(() => lines()).toContain('calendar year:Feb week:Monday');
  await data.getByLabel('Named by').selectOption('The year it starts in');
  await data.getByLabel('Week from').selectOption('Sunday');
  await data.getByLabel('Months', { exact: true }).selectOption('4-4-5 weeks');
  await expect
    .poll(() => lines().find((one) => one.startsWith('calendar')))
    .toMatch(/^calendar year:Feb week:Sunday weeks:4-4-5.* named:start/);
  await data.getByLabel('Currency').selectOption('EUR');
  await expect.poll(() => lines()).toContain('currency EUR');
  await undo(page).click();
  await expect(data.getByLabel('Currency')).toHaveValue('');
});

test('a choice goes on from the one before, also while the page still loads what that one changed', async ({
  page,
}) => {
  await withData(page);
  await settings(page).click();
  const data = panel(page, 'Data');
  await data.getByLabel('Year from').selectOption('February');
  await expect.poll(() => lines()).toContain('calendar year:Feb week:Monday');
  let asked = 0;
  let go = () => {};
  const slow = new Promise<void>((done) => (go = done));
  await page.route('**/api/dashboard/data?*', async (route) => {
    asked++;
    await slow;
    await route.continue();
  });
  // A change from outside makes the page load, and the choices come while it does.
  write('sales.csv', `${file('sales.csv').trimEnd()}\n`);
  write('shops.model', `${file('shops.model').trimEnd()}\n\n`);
  await expect.poll(() => asked).toBeGreaterThan(0);
  await data.getByLabel('Named by').selectOption('The year it starts in');
  await expect.poll(() => lines()).toContain('calendar year:Feb week:Monday named:start');
  await data.getByLabel('Week from').selectOption('Sunday');
  await expect.poll(() => lines()).toContain('calendar year:Feb week:Sunday named:start');
  go();
  await expect(data.getByLabel('Week from')).toHaveValue('6');
});

test('only a person marks a metric as verified, and a change to what it is made of takes the mark', async ({
  page,
}) => {
  await withData(page);
  await metric(page, 'Revenue').click();
  const open = panel(page, 'Metric');
  await open.getByRole('button', { name: 'Mark as verified' }).click();
  await expect(open.getByRole('group', { name: 'Verified' })).toContainText(
    /By .+, \d+ \w+ 20\d\d/,
  );
  await expect(list(page).getByLabel('Verified')).toBeVisible();
  await undo(page).click();
  await expect(open.getByRole('button', { name: 'Mark as verified' })).toBeVisible();
  await redo(page).click();
  await expect(open.getByRole('button', { name: 'Remove the mark' })).toBeVisible();
  await open.getByRole('button', { name: 'Remove the mark' }).click();
  await undo(page).click();
  await expect(open.getByRole('button', { name: 'Remove the mark' })).toBeVisible();

  const line = open.getByRole('textbox', { name: 'The metric as a line' });
  await line.fill('revenue = SUM(Sales[Revenue]) * 2 "Revenue"');
  await line.press('Enter');
  await expect(open.getByRole('button', { name: 'Mark as verified' })).toBeVisible();
  // The door that takes edits, which the AI's tools use too, has no such edit.
  const said = await page.evaluate(async () => {
    const edits = [{ op: 'verify', metric: 'revenue', by: 'Someone', on: '2026-12-30' }];
    const body = JSON.stringify({ path: 'shops.dash', edits });
    const headers = { 'content-type': 'application/json' };
    return (await fetch('/api/dashboard/model', { method: 'POST', headers, body })).ok;
  });
  expect(said).toBe(false);
  expect(readdirSync(engine.root).some((name) => name.endsWith('.model'))).toBe(true);
});

test('a column that can mean two things is a question, and the answer counts at once', async ({
  page,
}) => {
  await withData(page);
  write(
    'orders.csv',
    'Placed;Weight;Price\n03/04/2026;2;1,250\n05/04/2026;n/a;0,500\n06/04/2026;4;2,000\n07/04/2026;3;1,000\n08/04/2026;3;1,000\n09/04/2026;3;1,000\n',
  );
  const data = panel(page, 'Data');
  // Its questions open by themselves.
  await addFile(page, 'orders.csv');
  const asks = list(page).getByRole('button', { name: /fields have a question/ });
  await expect(asks).toHaveText('3 fields have a question');
  const question = (name: string) =>
    data.getByRole('group', { name: 'Questions' }).getByRole('listitem', { name });
  await expect(question('Placed')).toContainText('“03/04/2026” is 3 April');
  await expect(page.getByRole('status').filter({ hasText: 'The data was added.' })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await question('Placed').getByRole('button', { name: 'Dates, day first' }).click();
  await expect.poll(() => lines()).toContain('column Orders[Placed] is date, day first');
  await expect(asks).toHaveText('2 fields have a question');
  await question('Weight').getByRole('button', { name: 'Numbers' }).click();
  await expect.poll(() => lines()).toContain('column Orders[Weight] is number, empty "n/a"');
  await undo(page).click();
  await expect(asks).toHaveText('2 fields have a question');
  await redo(page).click();
  const last = list(page).getByRole('button', { name: '1 field has a question' });
  await expect(last).toBeVisible();

  // The field in the list leads to its question, and makes a metric once that is answered.
  await data.getByRole('button', { name: 'Close' }).click();
  await list(page).getByRole('button', { name: 'Orders', exact: true }).click();
  await field(page, 'Price').click();
  await panel(page, 'Field')
    .getByRole('button', { name: /is 0\.5/ })
    .click();
  await expect(last).toHaveCount(0);
  await panel(page, 'Field').getByRole('button', { name: 'New metric' }).click();
  await expect(metric(page, 'Price')).toBeVisible();
  await inModel(page);
  await metric(page, 'Price').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add to the page' }).click();
  await expect(page.locator('.db-board')).toContainText('6.75');

  // It can be asked again.
  await inModel(page);
  await field(page, 'Placed').click();
  await panel(page, 'Field').getByRole('button', { name: 'Ask again' }).click();
  await expect(last).toBeVisible();
});

test('a field that cannot be worked out says why, and the rest goes on', async ({ page }) => {
  await withData(page);
  write(
    'shops.model',
    `${file('shops.model').trim()}\nSales[Half] = Sales[Revenue] / 2\nSales[Margin] = Sales[Revenue] - Sales[Cost]\n`,
  );
  const wrong = list(page).getByRole('button', { name: 'Cannot be worked out Margin' });
  await expect(wrong).toBeVisible({ timeout: 15_000 });
  await wrong.click();
  await expect(panel(page, 'Field').getByRole('alert')).toContainText('Cost');
  await expect(page.locator('[data-field="Sales[Half]"]')).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await panel(page, 'Field').getByRole('button', { name: 'Delete' }).click();
  await expect(wrong).toHaveCount(0);
  await expect.poll(() => lines()).not.toContain('Sales[Margin] = Sales[Revenue] - Sales[Cost]');
});

test('a field is made in the list, stands in a widget, and has its new name there too', async ({
  page,
}) => {
  await withData(page);
  await list(page).getByRole('button', { name: 'New field', exact: true }).click();
  await page.locator('.dm-panel').getByRole('button', { name: 'Revenue', exact: true }).click();
  const own = panel(page, 'Field');
  const name = own.getByRole('textbox', { name: 'Name of the field' });
  await expect(name).toBeFocused();
  await page.keyboard.type('Size');
  await page.keyboard.press('Enter');
  await expect.poll(() => lines()).toContain('Sales[Size] = Sales[Revenue]');
  await own.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'In groups' }).click();
  await expect(own.getByRole('listitem')).toHaveCount(2);
  await expect
    .poll(() => file('shops.model'))
    .toMatch(/^Sales\[Size\] = IF\(Sales\[Revenue\] <= \d+, "Up to/m);

  const item = field(page, /^text Size/);
  await inModel(page);
  await item.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add to the page' }).click();
  const sentences = () => {
    const at = join(engine.root, 'shops.dash/widgets');
    if (!existsSync(at)) return [];
    return readdirSync(at)
      .filter((one) => one.endsWith('.json'))
      .map((one) => readFileSync(join(at, one), 'utf8'));
  };
  await expect.poll(() => sentences().join()).toContain('Size');
  await expect(page.locator('.db-board')).toContainText('Up to');

  await inModel(page);
  await item.click();
  await name.fill('Band');
  await name.press('Enter');
  await expect.poll(() => sentences().join()).toContain('Band');
  await own.getByRole('button', { name: 'Delete' }).click();
  await expect(own.getByRole('alert')).toContainText('still uses this');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await undo(page).click();
  await expect.poll(() => sentences().join()).toContain('Size');
  await expect(field(page, /^text Size/)).toBeVisible();
  await inModel(page);
  await expect(page.locator('.db-board')).toContainText('Up to');
});

test('a mixed column of a live workbook is a question too', async ({ page }) => {
  await empty(page);
  write(
    'plan.sheet/publish/shops.json',
    JSON.stringify({
      format: 'sheet-range.v1',
      name: 'shops',
      columns: [
        { name: 'Shop', type: 'text' },
        { name: 'Target', type: 'mixed' },
      ],
      rows: [
        ['Harbor', 200],
        ['Station', 'n/a'],
        ['Market', 300],
      ],
    }),
  );
  await page.getByRole('button', { name: 'Add data' }).first().click();
  await page.getByRole('dialog', { name: 'Files' }).getByRole('button', { name: 'shops' }).click();
  await list(page).getByRole('button', { name: '1 field has a question' }).click();
  await panel(page, 'Data')
    .getByRole('button', { name: /n\/a.* is blank/ })
    .first()
    .click();
  await expect
    .poll(() => lines().join())
    .toMatch(/column shops\[Target\] is number.*empty "n\/a"/i);
  await expect(field(page, 'number Target')).toBeVisible();
});

test('a table from a flow says that it waits, and comes in once the flow has run', async ({
  page,
}) => {
  writeShops(engine.root, 'shops.dash', {
    lines: 'table Kinds from ../weekly.flow!all_kinds\nkinds = COUNT(Kinds) "Kinds"\n',
    widgets: {
      kinds: {
        ...{ page: 'overview', place: { x: 0, y: 60, w: 12, h: 7 }, type: 'data' },
        sentence: 'Show Kinds as a big number',
      },
    },
  });
  mkdirSync(join(engine.root, 'weekly.flow/results'), { recursive: true });
  const { canvas } = await engine.call('open_dashboard', { path: 'shops.dash' });
  await page.goto(canvas);
  const waits = page.getByText('The table Kinds has no data yet.').first();
  await expect(waits).toBeVisible();
  const kinds = page.locator('[data-widget="kinds"]');
  await expect(kinds).toContainText('Waits for the table Kinds.');
  await expect(page.locator('[data-widget="revenue"]')).toContainText('$');
  copyFileSync(
    '../vendor/canvas-design/engine/crates/canvas-source/tests/files/types-none.parquet',
    join(engine.root, 'weekly.flow/results/all-kinds.parquet'),
  );
  write(
    'weekly.flow/results/all-kinds.json',
    JSON.stringify({
      format: 'table-result.v1',
      columns: [],
      rows: 1,
      made: '2026-12-30T09:05:00Z',
      from: [],
      by: [],
    }),
  );
  await expect(waits).toBeHidden({ timeout: 15_000 });
  await expect(kinds.locator('.db-big')).toHaveText('3');
});
