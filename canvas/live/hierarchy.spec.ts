// Hierarchies: fields put in order in the data model, and placed on a page, where clicks go down them.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { writeShops } from './harbour';
import { eachWithAnEngine, engine } from './started';
import { themed } from './themed';

eachWithAnEngine();

const path = () => join(engine.root, 'data/shops.model');
const levels = () =>
  readFileSync(path(), 'utf8')
    .split('\n')
    .filter((one) => one.startsWith('level '));
const list = (page: Page) =>
  page.getByRole('navigation', { name: 'Metrics and fields' }).getByRole('region', {
    name: 'Hierarchies',
  });
const item = (page: Page, name: string) => list(page).getByRole('button', { name, exact: true });
const panel = (page: Page) => page.getByRole('region', { name: 'Hierarchy', exact: true });
const rows = (page: Page) => panel(page).locator('[data-level]');
const inModel = (page: Page) =>
  page.getByRole('button', { name: 'Data model', exact: true }).click();
const pick = (page: Page, name: string) =>
  page.locator('.dm-panel').getByRole('button', { name, exact: true }).click();
const shot = async (page: Page, name: string) =>
  process.env.SHOTS && (await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }));

/** Each shop has a city of its own region, and some share one. */
async function open(page: Page, line = '') {
  writeShops(engine.root, 'shops.dash', {});
  const shops = join(engine.root, 'data/shops.csv');
  const [head, ...rest] = readFileSync(shops, 'utf8').trim().split('\n');
  const [region] = [head!.split(',').indexOf('Region')];
  writeFileSync(
    shops,
    `${head},City\n${rest.map((row, at) => `${row},${row.split(',')[region]} ${at % 2 ? 'port' : 'hill'}`).join('\n')}\n`,
  );
  const text = readFileSync(path(), 'utf8').replace(/^level .*\n/m, line);
  writeFileSync(path(), text);
  const { canvas } = await engine.call('open_dashboard', { path: 'shops.dash' });
  await page.goto(canvas);
  await expect(page.locator('[data-widget="revenue"]')).toContainText('$');
}

test('fields become a hierarchy, broad ones first, and clicks go down it on a page', async ({
  page,
}) => {
  await open(page);
  // Beside a page there is nothing to show yet.
  await expect(list(page)).toHaveCount(0);
  await inModel(page);
  await list(page).getByRole('button', { name: 'New hierarchy' }).click();
  await pick(page, 'Shop');
  await expect(rows(page)).toHaveText(['Shop12 values']);
  expect(levels()).toEqual([]);
  // Region has fewer values, so it goes above.
  await panel(page).getByRole('button', { name: 'Add a level' }).click();
  await pick(page, 'Region');
  await expect.poll(levels).toEqual(['level Shops[Region] > Shops[Shop]']);
  const name = panel(page).getByRole('textbox', { name: 'Name of the hierarchy' });
  await expect(name).toBeFocused();
  await page.keyboard.type('Places');
  await page.keyboard.press('Enter');
  await expect.poll(levels).toEqual(['level Shops[Region] > Shops[Shop] "Places"']);
  await panel(page).getByRole('button', { name: 'Add a level' }).click();
  await pick(page, 'City');
  await expect(rows(page)).toHaveText([/^Region/, /^City/, /^Shop/]);
  await expect.poll(levels).toEqual(['level Shops[Region] > Shops[City] > Shops[Shop] "Places"']);

  // One press puts all of it on the page.
  await inModel(page);
  await item(page, 'Places').click();
  const made = page.locator('.db-board > [data-widget]').filter({
    has: page.getByRole('heading', { name: 'Revenue by Region' }),
  });
  const text = () =>
    readdirSync(join(engine.root, 'shops.dash/widgets'))
      .map((one) => readFileSync(join(engine.root, 'shops.dash/widgets', one), 'utf8'))
      .join();
  await expect.poll(text).toMatch(/Show Revenue.* by Region as bars/);
  const names = made.locator('.dc-chart-picture');
  await expect(names).toBeVisible();
  await made.scrollIntoViewIfNeeded();
  await shot(page, 'h-placed');
  const { width } = (await names.boundingBox())!;
  for (const inside of [/ (hill|port)/, /Harbour|Station|Mill|Quarry|Bridge|Orchard|Square/]) {
    const press = () => names.click({ position: { x: width * 0.3, y: 24 } });
    await press();
    await page.waitForTimeout(600);
    await press();
    await expect(names).toContainText(inside);
    await page.waitForTimeout(600);
  }
  await shot(page, 'h-opened');
});

test('levels are dragged into order, moved with the keys, and taken from the picture', async ({
  page,
}) => {
  await open(page, 'level Shops[Region] > Shops[Shop] "Places"\n');
  await inModel(page);
  await item(page, 'Places').click();
  await rows(page)
    .first()
    .dragTo(rows(page).last(), { targetPosition: { x: 40, y: 24 } });
  await expect.poll(levels).toEqual(['level Shops[Shop] > Shops[Region] "Places"']);
  await expect(panel(page)).toContainText('Region has fewer values than Shop');
  await rows(page).last().focus();
  await page.keyboard.press('Shift+ArrowUp');
  await expect.poll(levels).toEqual(['level Shops[Region] > Shops[Shop] "Places"']);
  await expect(rows(page).first()).toBeFocused();

  // A field of the picture, let go between the two.
  const city = (await page.locator('[data-field="Shops[City]"]').boundingBox())!;
  const shop = (await rows(page).last().boundingBox())!;
  await page.mouse.move(city.x + 60, city.y + 12);
  await page.mouse.down();
  await page.mouse.move(shop.x + 60, shop.y + 2, { steps: 8 });
  await expect(rows(page).last().locator('..')).toHaveAttribute('data-drop', 'before');
  await shot(page, 'h-dragging');
  await page.mouse.up();
  await expect.poll(levels).toEqual(['level Shops[Region] > Shops[City] > Shops[Shop] "Places"']);
  await rows(page).nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove this level' }).click();
  await expect.poll(levels).toEqual(['level Shops[Region] > Shops[Shop] "Places"']);
  // One of the list goes in too, and one that has no place there says why.
  const fields = page
    .getByRole('navigation', { name: 'Metrics and fields' })
    .getByRole('region', { name: 'Fields' });
  await fields.getByRole('button', { name: 'date Date' }).dragTo(rows(page).last());
  await expect(panel(page).getByRole('alert')).toHaveText(
    'Dates go from year to day by themselves.',
  );
  await panel(page).getByRole('button', { name: 'Delete' }).click();
  await expect.poll(levels).toEqual([]);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(item(page, 'Places')).toBeVisible();
});

test('a field that opens something already is refused, and a used one keeps its hierarchy', async ({
  page,
}) => {
  await open(page, 'level Shops[Region] > Shops[Shop] "Places"\n');
  await inModel(page);
  const card = page.locator('.dm-table');
  await card.locator('[data-field="Shops[City]"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Hierarchy from this' }).click();
  await panel(page).getByRole('button', { name: 'Add a level' }).click();
  await pick(page, 'Region');
  await expect(panel(page).getByRole('alert')).toHaveText('Places begins with Region already.');
  // From a linked column of another table, it is the one of the shops.
  await card.locator('[data-field="Sales[Shop]"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Hierarchy from this' }).click();
  await expect(rows(page)).toHaveAttribute('data-level', 'Shops[Shop]');
  await card.locator('[data-field="Shops[Region]"]').click();
  const field = page.getByRole('region', { name: 'Field', exact: true });
  await field.getByRole('button', { name: 'Places', exact: true }).click();
  await expect(rows(page)).toHaveCount(2);
});

for (const scheme of ['light', 'dark'] as const)
  test(`a hierarchy can be read and reached, ${scheme}`, async ({ page }) => {
    await themed(page, scheme);
    await open(page, 'level Shops[Region] > Shops[City] > Shops[Shop] "Places"\n');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await inModel(page);
    await item(page, 'Places').click();
    await expect(rows(page)).toHaveCount(3);
    await shot(page, `h-${scheme}`);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });

test('it goes into a chart that is there, and Insert has it too', async ({ page }) => {
  await open(page, 'level Shops[Region] > Shops[Shop] "Places"\n');
  const text = (id: string) =>
    readFileSync(join(engine.root, `shops.dash/widgets/${id}.json`), 'utf8');
  await item(page, 'Places').dragTo(page.locator('[data-widget="revenue"]'));
  await expect.poll(() => text('revenue')).toMatch(/by Region/);
  const board = page.locator('.db-board > [data-widget]');
  const count = await board.count();
  await page.getByRole('button', { name: 'Insert', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Metric or field…' }).click();
  await page
    .getByRole('dialog', { name: 'Metric or field' })
    .getByRole('button', { name: 'Places', exact: true })
    .click();
  await expect(board).toHaveCount(count + 1);
});

test('the AI can give a draft a hierarchy', async ({ page }) => {
  writeShops(engine.root, 'shops.dash', {});
  await engine.call('draft_dashboard', {
    path: 'data/places.dash',
    title: 'Places',
    model: [
      'table Sales from sales.csv date:Date',
      'table Shops from shops.csv',
      'link Sales[Shop] -> Shops[Shop]',
      'level Shops[Region] > Shops[Shop] "Places"',
      'revenue = SUM(Sales[Revenue]) "Revenue"',
    ],
    questions: [{ asks: 'Where do we sell?', metrics: ['revenue'], by: ['Shops[Region]'] }],
  });
  const { canvas } = await engine.call('open_dashboard', { path: 'data/places.dash' });
  await page.goto(canvas);
  await expect(item(page, 'Places')).toBeVisible();
});

test('the AI sets up data while the data model is open, and one undo takes it back', async ({
  page,
}) => {
  await open(page);
  // An empty line can stay behind.
  const filled = () =>
    readFileSync(path(), 'utf8')
      .split('\n')
      .filter((one) => one);
  const was = filled();
  writeFileSync(
    join(engine.root, 'data/owners.csv'),
    'City,Owner\nNorth port,Dana\nNorth hill,Sam\n',
  );
  await inModel(page);
  await expect(page.getByRole('region', { name: 'Shops', exact: true })).toBeVisible();
  const made = await engine.call('change_model', {
    path: 'shops.dash',
    batch: 'owners',
    lines: [
      'table Owners from owners.csv',
      'link Shops[City] -> Owners[City]',
      'level Shops[Region] > Shops[Shop] "Places"',
    ],
  });
  expect(made.links[0].withoutMatch).toBeGreaterThan(0);
  await expect(page.getByRole('region', { name: 'Owners', exact: true })).toBeVisible();
  await expect(item(page, 'Places')).toBeVisible();
  await shot(page, 'ai-model');
  await inModel(page);
  await expect(page.locator('[data-widget="revenue"]')).toContainText('$');
  await page.keyboard.press('Alt+z');
  await expect.poll(filled).toEqual(was);
  await expect(page.locator('[data-widget="revenue"]')).toContainText('$');
});
