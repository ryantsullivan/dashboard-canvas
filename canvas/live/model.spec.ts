// The data model: the picture of the tables and their links, and that everything about the data is changed there.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { writeShops } from './harbour';
import { eachWithAnEngine, engine } from './started';
import { themed } from './themed';

eachWithAnEngine();

const lines = () => readFileSync(join(engine.root, 'data/shops.model'), 'utf8').split('\n');
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const field = (page: Page, table: string, name: string) =>
  page.locator(`[data-field="${table}[${name}]"]`);
const panel = (page: Page, name: string) => card(page, name);
const list = (page: Page) => page.getByRole('navigation', { name: 'Metrics and fields' });
const view = (page: Page) => page.getByRole('button', { name: 'Data model', exact: true });
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
const joint = (page: Page, name: RegExp) => page.locator('.dm-joint').and(page.getByLabel(name));

async function open(page: Page, more = '', files: Record<string, string> = {}) {
  const put = (name: string, text: string) => writeFileSync(join(engine.root, 'data', name), text);
  writeShops(engine.root, 'shops.dash', { lines: more });
  put('places.csv', 'Place,City,Opened\nHarbour,Lund,2019-04-01\nStation,Ystad,2020-05-01\n');
  put('rota.csv', 'Shop,Day,Staff\nHarbour,Mon,3\nHarbour,Tue,4\nStation,Mon,2\nStation,Tue,2\n');
  put(
    'meals.csv',
    'Shop,Day,Meals\nHarbour,Mon,30\nHarbour,Tue,41\nHarbour,Tue,5\nStation,Mon,22\n',
  );
  for (const [name, text] of Object.entries(files)) put(name, text);
  const { canvas } = await engine.call('open_dashboard', { path: 'shops.dash' });
  await page.goto(canvas);
  await expect(page.locator('[data-widget="revenue"]')).toContainText('$');
  await view(page).click();
  await expect(card(page, 'Sales')).toBeVisible();
}
/** With the pointer, as somebody does it. */
async function drag(page: Page, from: Locator, to: Locator) {
  const middle = async (one: Locator) => {
    const box = (await one.boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  await page.mouse.move(...(await middle(from)));
  await page.mouse.down();
  await page.mouse.move(...(await middle(to)), { steps: 8 });
}

for (const scheme of ['light', 'dark'] as const)
  test(`tables, fields and links can be read and reached, ${scheme}`, async ({ page }) => {
    await themed(page, scheme);
    await open(page, 'table Places from places.csv\nlink Shops[Shop] -> Places[Place]\n');
    await expect(page.locator('.dm-table')).toHaveCount(4);
    await expect(page.locator('.dm-joint')).toHaveCount(3);
    // What does not fit says so on the line, and why in its panel.
    const wrong = joint(page, /^Shops to Places/);
    await expect(wrong).toHaveAccessibleName(/10 of 12 rows of Shops have no match, such as/);
    if (process.env.SHOTS)
      await page.screenshot({ path: `${process.env.SHOTS}/model-${scheme}.png` });
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await wrong.click();
    await expect(panel(page, 'Link')).toContainText('They count under a blank.');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    if (process.env.SHOTS)
      await page.screenshot({ path: `${process.env.SHOTS}/link-${scheme}.png` });
  });

test('a field dragged onto another table links the two, in the order that the rows need', async ({
  page,
}) => {
  await open(page, 'table Places from places.csv\n');
  await expect(page.getByText('Drag a field onto the same field of another table')).toBeVisible();
  // Escape lets go of it.
  await drag(page, field(page, 'Places', 'Place'), field(page, 'Shops', 'Shop'));
  await expect(field(page, 'Shops', 'Shop')).toHaveAttribute('data-over');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/dragging.png` });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.dm-joint')).toHaveCount(2);
  await drag(page, field(page, 'Shops', 'Shop'), field(page, 'Places', 'Place'));
  await page.mouse.up();
  await expect(panel(page, 'Link')).toBeVisible();
  // Two shops of twelve have a place, and both places have a shop. So a place leads to its shop.
  await expect.poll(lines).toContain('link Places[Place] -> Shops[Shop]');
  await expect(panel(page, 'Link')).toContainText('All 2 rows of Places have a match.');

  // One that would give a second way is refused, with the reason.
  await drag(page, field(page, 'Sales', 'Shop'), field(page, 'Places', 'Place'));
  await page.mouse.up();
  await expect(page.getByRole('alert')).toContainText(
    'Sales would lead to Shops in two ways, and they could give different answers.',
  );
  await panel(page, 'Link').getByRole('button', { name: 'Remove the link' }).click();
  await expect.poll(lines).not.toContain('link Places[Place] -> Shops[Shop]');
  await undo(page).click();
  await expect.poll(lines).toContain('link Places[Place] -> Shops[Shop]');
  await expect(page.locator('.dm-joint')).toHaveCount(3);
});

test('where both tables have a value more than once, a second field is asked for', async ({
  page,
}) => {
  await open(page, 'table Rota from rota.csv\ntable Meals from meals.csv\n');
  await drag(page, field(page, 'Rota', 'Shop'), field(page, 'Meals', 'Shop'));
  await page.mouse.up();
  const link = panel(page, 'Link');
  await expect(link).toContainText('Add another field that both have');
  expect(lines().filter((one) => /^link .*Meals/.test(one))).toEqual([]);
  await link.getByRole('button', { name: 'And another field' }).click();
  const pick = (name: string) =>
    page.locator('.dm-panel').getByRole('button', { name, exact: true }).click();
  await pick('Day');
  await pick('Day');
  await expect.poll(lines).toContain('link Meals[Shop], Meals[Day] -> Rota[Shop], Rota[Day]');
  await expect(link).toContainText('All 4 rows of Meals have a match.');
  await expect(page.locator('.dm-joint')).toHaveCount(3);
});

test('a shop with two tags counts under both, and the chart says so', async ({ page }) => {
  const tags = 'Shop,Tag\nHarbour,Old\nHarbour,Large\nStation,Old\nNowhere,New\n';
  await open(page, 'table Tags from tags.csv\n', { 'tags.csv': tags });
  // A list with each shop once: what the tags divide has to be asked for.
  await drag(page, field(page, 'Shops', 'Shop'), field(page, 'Tags', 'Shop'));
  await page.mouse.up();
  const link = panel(page, 'Link');
  await expect.poll(lines).toContain('link Tags[Shop] -> Shops[Shop]');
  await link.getByRole('button', { name: 'Divide Shops by Tags too' }).click();
  await expect.poll(lines).toContain('link Tags[Shop] <-> Shops[Shop]');
  await expect(link).toContainText('1 of 12 rows of Shops match more than one of Tags, up to 2.');
  // “Shop” alone means two fields from now on, so the widgets that had it say which.
  const sentences = () => {
    const at = join(engine.root, 'shops.dash/widgets');
    return readdirSync(at).map((one) => readFileSync(join(at, one), 'utf8'));
  };
  await expect.poll(() => sentences().join()).toContain('by Shops[Shop]');
  expect(sentences().filter((one) => /\bby Shop\b(?!s)/.test(one))).toEqual([]);
  await expect(link).toContainText('Such a row counts under each of them, and once in the total.');
  await expect(page.locator('.dm-end', { hasText: 'one' })).toHaveCount(1);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/several.png` });
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await link.getByRole('button', { name: 'Remove the link' }).click();
  await expect.poll(() => lines().join()).not.toContain('<->');

  // Both have the shop more than once, so a row matches several or another field is missing.
  await drag(page, field(page, 'Sales', 'Shop'), field(page, 'Tags', 'Shop'));
  await page.mouse.up();
  await expect(link).toContainText('Add another field that both have');
  await expect(link).not.toContainText('<->');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/repeats.png` });
  await link.getByRole('button', { name: 'Let a row match several' }).click();
  await expect.poll(lines).toContain('link Sales[Shop] <-> Tags[Shop]');
});

test('a table goes by another date, moves, and is taken out with its links', async ({ page }) => {
  await open(page, 'table Places from places.csv\n');
  const head = card(page, 'Places').getByRole('button', { name: 'Places', exact: true });
  await head.click();
  const table = panel(page, 'Table');
  await expect(table).toContainText('2 rows');
  await table.getByLabel('Goes by').selectOption('Opened');
  await expect.poll(lines).toContain('table Places from places.csv date:Opened');
  const x = async () => (await head.boundingBox())!.x;
  const before = await x();
  await head.focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(x).toBeGreaterThan(before);
  await head.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Arrange tables' }).click();
  await expect.poll(x).toBe(before);
  await head.click();
  await table.getByRole('button', { name: 'Remove from the data' }).click();
  await expect(head).toHaveCount(0);
  await expect.poll(() => lines().join()).not.toContain('Places');
  // One that widgets need stays, and it says why.
  await card(page, 'Sales').getByRole('button', { name: 'Sales', exact: true }).click();
  await table.getByRole('button', { name: 'Remove from the data' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'still uses this data' })).toBeVisible();
});

test('the list places things on a page, and leads to where they are changed', async ({ page }) => {
  await open(page);
  await expect(list(page).getByRole('button', { name: 'New metric', exact: true })).toBeVisible();
  // While the data is shown none of the pages is, and a press on one goes there.
  const pages = page.getByRole('navigation', { name: 'Pages' });
  await expect(pages.locator('[aria-current]')).toHaveCount(0);
  await pages.getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(pages.locator('[aria-current]')).toHaveText('Overview');
  await expect(card(page, 'Sales')).toHaveCount(0);
  await view(page).click();
  await view(page).click();
  const board = page.locator('.db-board > [data-widget]');
  await expect(board.first()).toBeVisible();
  const count = await board.count();
  await expect(list(page).getByRole('button', { name: /^New /, exact: true })).toHaveCount(0);
  await list(page).getByRole('button', { name: 'Cost', exact: true }).click();
  await expect(board).toHaveCount(count + 1);
  await expect(panel(page, 'Metric')).toHaveCount(0);
  await list(page).getByRole('button', { name: 'Cost', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open in the data model' }).click();
  await expect(panel(page, 'Metric')).toBeVisible();
  await expect(card(page, 'Sales')).toBeVisible();
  // What uses it leads back to the page.
  await panel(page, 'Metric')
    .getByRole('group', { name: 'Used in' })
    .getByRole('button', { name: /^Widget/ })
    .first()
    .click();
  await expect(board.first()).toBeVisible();
  await expect(panel(page, 'Metric')).toHaveCount(0);
});

test('in a narrow window the picture has the room, and a panel lies over it', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 800 });
  await open(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/narrow.png` });
  await card(page, 'Sales').getByRole('button', { name: 'Sales', exact: true }).click();
  await expect(panel(page, 'Table')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel(page, 'Table')).toHaveCount(0);
  await expect(card(page, 'Sales')).toBeVisible();
});

test('a mistake that somebody writes into the model file says so', async ({ page }) => {
  await open(page);
  const path = join(engine.root, 'data/shops.model');
  const good = readFileSync(path, 'utf8');
  writeFileSync(path, good.replace(/^link .*$/m, 'link Sales[Nowhere] -> Shops[Shop]'));
  // The tables stay, and the link says what is wrong with it.
  const wrong = joint(page, /^Sales to Shops/);
  await expect(wrong).toHaveAccessibleName(/Nowhere/, { timeout: 15_000 });
  await wrong.click();
  await expect(panel(page, 'Link').locator('.dm-problem')).toContainText('Nowhere');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/mistake.png` });
  // A line that nobody can read stops the rest, so that no number is wrong.
  writeFileSync(path, good.replace(/^link .*$/m, 'link Sales to somewhere'));
  await expect(page.locator('.db-model-gone')).not.toBeEmpty({ timeout: 15_000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/broken.png` });
  writeFileSync(path, good);
  await expect(page.locator('.dm-joint')).toHaveCount(2, { timeout: 15_000 });
});
