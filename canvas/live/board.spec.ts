import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { eachWithAnEngine, engine, repo, startAgain } from './started';
import { themed } from './themed';

eachWithAnEngine();

const PATH = 'reports/harbour-shops.dash';
const file = (id: string) => join(engine.root, PATH, `widgets/${id}.json`);
const onDisk = (id: string) => JSON.parse(readFileSync(file(id), 'utf8'));
const placeOnDisk = (id: string) => {
  const { x, y, w, h } = onDisk(id).place;
  return `${x},${y} ${w}x${h}`;
};
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);
const saved = (page: Page) => expect(page.locator('.dc-topbar')).toContainText('Saved');

/** The example dashboard, opened in a page. */
async function open(page: Page): Promise<string> {
  cpSync(join(repo, 'examples/harbour-shops.dash'), join(engine.root, PATH), { recursive: true });
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(widget(page, 'revenue')).toBeVisible();
  await saved(page);
  return canvas;
}

/** Drags a widget by its middle, by so many columns and rows. */
async function drag(page: Page, id: string, columns: number, rows: number) {
  const box = (await widget(page, id).boundingBox())!;
  const column = (await page.locator('.db-board').boundingBox())!.width / 48;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + columns * column, y + rows * 16, { steps: 8 });
  await page.mouse.up();
}

test('a widget that is dragged is saved, others see it, and one undo takes it back', async ({
  page,
  context,
}) => {
  const canvas = await open(page);
  const before = readFileSync(file('revenue-by-month'), 'utf8');
  const other = await context.newPage();
  await other.goto(canvas);
  await expect(widget(other, 'revenue-by-month')).toBeVisible();
  const was = (await widget(other, 'revenue-by-month').boundingBox())!;

  await drag(page, 'revenue-by-month', 6, 0);
  await expect.poll(() => placeOnDisk('revenue-by-month')).toBe('6,12 32x20');
  await saved(page);
  // Only its place changed, and nothing else in the file.
  expect(onDisk('revenue-by-month')).toEqual({
    ...JSON.parse(before),
    place: { x: 6, y: 12, w: 32, h: 20 },
  });
  await expect
    .poll(async () => (await widget(other, 'revenue-by-month').boundingBox())!.x)
    .toBeGreaterThan(was.x + 50);

  await page.keyboard.press('Control+z');
  await expect.poll(() => readFileSync(file('revenue-by-month'), 'utf8')).toBe(before);
  await page.keyboard.press('Control+y');
  await expect.poll(() => placeOnDisk('revenue-by-month')).toBe('6,12 32x20');
  // It is there after the page is opened again too.
  await page.reload();
  await expect(widget(page, 'revenue-by-month')).toBeVisible();
  expect(placeOnDisk('revenue-by-month')).toBe('6,12 32x20');
});

test('a widget that makes room is saved in the same step', async ({ page }) => {
  await open(page);
  // Across the two numbers, which are in one group and stand side by side.
  await drag(page, 'revenue-by-month', 0, -8);
  await expect.poll(() => placeOnDisk('revenue-by-month')).toBe('0,4 32x20');
  await expect.poll(() => placeOnDisk('revenue')).toBe('0,24 12x8');
  await expect.poll(() => placeOnDisk('profit')).toBe('12,24 12x8');
  await page.keyboard.press('Control+z');
  await expect.poll(() => placeOnDisk('profit')).toBe('12,4 12x8');
  expect([placeOnDisk('revenue'), placeOnDisk('revenue-by-month')]).toEqual([
    '0,4 12x8',
    '0,12 32x20',
  ]);
});

test('arrow keys in a row are one step to undo, and a name after them is another', async ({
  page,
}) => {
  await open(page);
  await widget(page, 'revenue-by-month').click();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await expect.poll(() => placeOnDisk('revenue-by-month')).toBe('3,12 32x20');
  const title = page.getByRole('textbox', { name: 'Dashboard title' });
  await title.fill('Shops');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+z');
  await expect(title).toHaveValue('Harbour shops');
  expect(placeOnDisk('revenue-by-month')).toBe('3,12 32x20');
  await page.keyboard.press('Control+z');
  await expect.poll(() => placeOnDisk('revenue-by-month')).toBe('0,12 32x20');
});

test('a copy is a new file with all of the first, and Delete takes one away', async ({ page }) => {
  await open(page);
  const names = () => readdirSync(join(engine.root, PATH, 'widgets')).sort();
  const before = names();
  await widget(page, 'revenue-by-month').click();
  await page.keyboard.press('Control+d');
  await expect.poll(() => names().length).toBe(before.length + 1);
  const made = names()
    .find((name) => !before.includes(name))!
    .replace('.json', '');
  const { place, ...rest } = onDisk(made);
  const { place: first, ...same } = onDisk('revenue-by-month');
  expect(rest).toEqual(same);
  expect(place).not.toEqual(first);
  await page.keyboard.press('Delete');
  await expect.poll(names).toEqual(before);

  await widget(page, 'revenue-by-month').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect.poll(() => existsSync(file('revenue-by-month'))).toBe(false);
  await page.keyboard.press('Control+z');
  await expect.poll(() => existsSync(file('revenue-by-month'))).toBe(true);
});

test('a change in the files moves the widget on the page, and undo leaves it there', async ({
  page,
}) => {
  await open(page);
  await drag(page, 'revenue-by-month', 6, 0);
  await expect.poll(() => placeOnDisk('revenue-by-month')).toBe('6,12 32x20');
  const at = (await widget(page, 'revenue-by-month').boundingBox())!;
  const now = { ...onDisk('revenue-by-month'), place: { x: 10, y: 12, w: 32, h: 20 } };
  writeFileSync(file('revenue-by-month'), JSON.stringify(now));
  await expect
    .poll(async () => (await widget(page, 'revenue-by-month').boundingBox())!.x)
    .toBeGreaterThan(at.x + 30);
  await page.keyboard.press('Control+z');
  await saved(page);
  expect(placeOnDisk('revenue-by-month')).toBe('10,12 32x20');
});

test('what is dragged while the engine is away is saved once it is back', async ({ page }) => {
  const canvas = await open(page);
  await engine.stop();
  await expect(page.getByText(/The canvas has stopped/)).toBeVisible();
  await drag(page, 'revenue-by-month', 6, 0);
  startAgain(canvas);
  await expect(page.getByText(/The canvas has stopped/)).toBeHidden({ timeout: 15_000 });
  await expect.poll(() => placeOnDisk('revenue-by-month')).toBe('6,12 32x20');
});

test('a comment on a widget is saved with it, and leads back to it from another page', async ({
  page,
}) => {
  await open(page);
  await widget(page, 'revenue-by-month').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Comment' }).click();
  await page
    .getByRole('textbox', { name: 'Comment on Against target', exact: true })
    .fill('Is this final?');
  await page.keyboard.press('Control+Enter');
  const comments = join(engine.root, PATH, 'comments');
  await expect.poll(() => readdirSync(comments).length).toBe(2);
  const made = readdirSync(comments).find((name) => name !== 'why-june.json')!;
  expect(JSON.parse(readFileSync(join(comments, made), 'utf8'))).toMatchObject({
    anchor: { widget: 'revenue-by-month' },
    comments: [{ body: 'Is this final?' }],
  });

  await page
    .getByRole('navigation', { name: 'Pages' })
    .getByRole('button', { name: 'Shop by shop' })
    .first()
    .click();
  await expect(widget(page, 'shops')).toBeVisible();
  await expect(widget(page, 'revenue-by-month')).toHaveCount(0);
  await page
    .getByRole('region', { name: 'Suggestions and comments' })
    .getByText('Is this final?')
    .click();
  await expect(widget(page, 'revenue-by-month')).toHaveAttribute('data-selected', 'true');
});

test('the page with its widgets passes axe, in both themes', async ({ page }) => {
  await open(page);
  await widget(page, 'revenue-by-month').click();
  await expect(page.getByRole('toolbar', { name: 'Selection' })).toBeVisible();
  for (const colorScheme of ['light', 'dark'] as const) {
    await themed(page, colorScheme);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
});
