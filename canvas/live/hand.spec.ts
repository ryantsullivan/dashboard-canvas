// What a person changes by hand: words, new widgets, copies, explorations and earlier versions.
import { cpSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { eachWithAnEngine, engine, repo } from './started';
import { themed } from './themed';

eachWithAnEngine();

const PATH = 'reports/harbour-shops.dash';
type Fields = Record<string, unknown> & { place: Record<'x' | 'y' | 'w' | 'h', number> };
const read = (id: string, path = PATH): Fields =>
  JSON.parse(readFileSync(join(engine.root, path, `widgets/${id}.json`), 'utf8'));
const ids = (path = PATH) =>
  readdirSync(join(engine.root, path, 'widgets')).map((name) => name.replace('.json', ''));
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);
const saved = (page: Page) => expect(page.locator('.dc-topbar')).toContainText('Saved');
const words = (page: Page) => page.getByRole('textbox', { name: 'Words', exact: true });
const title = (page: Page) => page.getByRole('textbox', { name: 'Title', exact: true });
const openPage = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Pages' })
    .getByRole('button', { name, exact: true })
    .click();
type Panel = 'Version history' | 'Explorations';
const panel = (page: Page, name: Panel) => page.getByRole('region', { name });
const show = async (page: Page, name: Panel) => {
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name }).click();
  await expect(panel(page, name)).toBeVisible();
};
/** The one widget file that was not there before. */
const madeSince = async (before: string[], count = 1): Promise<string[]> => {
  const made = () => ids().filter((id) => !before.includes(id));
  await expect.poll(() => made().length).toBe(count);
  return made();
};

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

async function open(page: Page): Promise<string> {
  cpSync(join(repo, 'examples/harbour-shops.dash'), join(engine.root, PATH), { recursive: true });
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(widget(page, 'revenue')).toBeVisible();
  await saved(page);
  return canvas;
}

test('words are changed where they stand, others see them come, and one undo takes them back', async ({
  page,
  context,
}) => {
  const canvas = await open(page);
  const other = await context.newPage();
  await other.goto(canvas);
  await widget(page, 'headline').dblclick();
  await expect(words(page)).toBeFocused();
  await page.keyboard.type(' It grows.');
  await expect(widget(other, 'headline')).toContainText('so far. It grows.');
  await page.keyboard.press('Escape');
  await expect(words(page)).toHaveCount(0);
  await expect(widget(page, 'headline')).toBeFocused();
  await expect
    .poll(() => read('headline').words)
    .toBe('Revenue is {gap} against target so far. It grows.');
  await page.keyboard.press('Control+z');
  await expect.poll(() => read('headline').words).toBe('Revenue is {gap} against target so far.');
});

test('a title is changed by a double-click, by F2, and taken away by leaving it empty', async ({
  page,
}) => {
  await open(page);
  await widget(page, 'revenue-by-month').getByRole('heading').dblclick();
  await expect(title(page)).toHaveValue('Against target');
  await page.keyboard.type('The gap closed');
  await page.keyboard.press('Enter');
  await expect.poll(() => read('revenue-by-month').title).toBe('The gap closed');
  await page.keyboard.press('F2');
  await expect(title(page)).toBeFocused();
  await page.keyboard.press('Delete');
  // A press on something else ends it, and goes there at once.
  await widget(page, 'shops').or(widget(page, 'year')).first().click();
  await expect(title(page)).toHaveCount(0);
  await expect.poll(() => 'title' in read('revenue-by-month')).toBe(false);
  await expect(widget(page, 'revenue-by-month')).toContainText('Show Against');
});

test('words put in from the menu make the widget grow, and all of it is one step', async ({
  page,
}) => {
  await open(page);
  const before = ids();
  const month = read('revenue-by-month').place;
  await widget(page, 'revenue-by-month').click();
  await page.getByRole('button', { name: 'Insert' }).click();
  await page.getByRole('menuitem', { name: 'Words' }).click();
  await expect(words(page)).toBeFocused();
  for (const line of ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight']) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
  await page.keyboard.type('Nine');
  await page.keyboard.press('Escape');
  const [id] = await madeSince(before);
  await expect.poll(() => String(read(id!).words)).toMatch(/^One\nTwo\n[^]*Nine$/);
  const { place } = read(id!);
  expect([place.x, place.y, place.w]).toEqual([month.x, month.y + month.h, 24]);
  expect(place.h).toBeGreaterThan(6);
  const cut = await widget(page, id!)
    .locator('.db-shown')
    .evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(cut).toBeLessThanOrEqual(0);
  await page.keyboard.press('Control+z');
  await expect.poll(ids).toEqual(before);
});

test('a right-click puts a heading where it was pressed', async ({ page }) => {
  await open(page);
  await openPage(page, 'Shop by shop');
  const before = ids();
  const box = (await page.locator('.db-board').boundingBox())!;
  await page.mouse.click(box.x + 200, box.y + box.height - 40, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Insert' }).hover();
  await page.getByRole('menuitem', { name: 'Heading' }).click();
  await expect(title(page)).toBeFocused();
  await page.keyboard.type('Costs');
  await page.keyboard.press('Enter');
  const [id] = await madeSince(before);
  await expect.poll(() => read(id!).title).toBe('Costs');
  expect(read(id!)).toMatchObject({ page: 'shops', type: 'words' });
  expect(read(id!).place.y).toBe(Math.floor((box.height - 40) / 16));
});

test('widgets go to another page with their group, by keys and from the menu', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  const before = ids();
  // The two numbers are a group, so a press takes both.
  await widget(page, 'revenue').click();
  await page.keyboard.press('Control+c');
  await openPage(page, 'Shop by shop');
  await page.keyboard.press('Control+v');
  const made = await madeSince(before, 2);
  const [a, b] = made.map((id) => read(id));
  expect([a!.page, b!.page]).toEqual(['shops', 'shops']);
  expect(a!.group).toBe(b!.group);
  expect(a!.group).not.toBe(read('revenue').group);
  expect(made.map((id) => read(id).sentence).sort()).toEqual(
    [read('revenue').sentence, read('profit').sentence].sort(),
  );
  await expect(page.locator('.db-widget[data-selected]')).toHaveCount(2);
  // They are over nothing.
  const all = ids()
    .map((id) => read(id))
    .filter((one) => one.page === 'shops');
  for (const p of all)
    for (const q of all)
      if (p !== q)
        expect(
          p.place.x < q.place.x + q.place.w &&
            q.place.x < p.place.x + p.place.w &&
            p.place.y < q.place.y + q.place.h &&
            q.place.y < p.place.y + p.place.h,
        ).toBe(false);
  await page.keyboard.press('Control+z');
  await expect.poll(ids).toEqual(before);

  await openPage(page, 'Overview');
  await widget(page, 'revenue-by-month').click({ button: 'right' });
  const menu = await page.getByRole('menuitem').allTextContents();
  expect(menu.slice(0, 5).map((one) => one.replace(/(Ctrl|F2).*$/, ''))).toEqual([
    'Cut',
    'Copy',
    'Paste',
    'Duplicate',
    'Edit title',
  ]);
  await page.getByRole('menuitem', { name: 'Cut' }).click();
  await expect.poll(() => ids().includes('revenue-by-month')).toBe(false);
  await openPage(page, 'Shop by shop');
  await page.keyboard.press('Control+v');
  const [moved] = await madeSince(before);
  expect(read(moved!).chart).toEqual(
    JSON.parse(
      readFileSync(join(repo, 'examples/harbour-shops.dash/widgets/revenue-by-month.json'), 'utf8'),
    ).chart,
  );
});

test('words from another program become a widget that shows all of them', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  const before = ids();
  const text = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join('\n');
  await page.evaluate((all) => navigator.clipboard.writeText(all), text);
  await page.keyboard.press('Control+v');
  const [id] = await madeSince(before);
  await expect.poll(() => read(id!).words).toBe(text);
  await expect.poll(() => read(id!).place.h).toBeGreaterThan(12);
  await page.keyboard.press('Control+z');
  await expect.poll(ids).toEqual(before);
  // In a field the same key is the field's.
  await page.getByRole('textbox', { name: 'Dashboard title' }).focus();
  await page.keyboard.press('Control+v');
  await page.keyboard.press('Escape');
  await saved(page);
  expect(ids()).toEqual(before);
});

test('a version is looked at before it is restored, and one undo takes that back', async ({
  page,
}) => {
  await open(page);
  const chart = widget(page, 'revenue-by-month');
  await show(page, 'Version history');
  const list = panel(page, 'Version history');
  await expect(list.getByRole('textbox')).toBeFocused();
  await list.getByRole('textbox').fill('Before the meeting');
  await page.keyboard.press('Enter');
  const kept = list.getByRole('button', { name: /^Before the meeting/ });
  await expect(kept).toBeVisible();
  await chart.getByRole('heading').dblclick();
  await page.keyboard.type('Something else');
  await page.keyboard.press('Enter');
  await expect.poll(() => read('revenue-by-month').title).toBe('Something else');

  const earlier = page.getByRole('region', { name: 'Earlier version' });
  await kept.click();
  await expect(earlier).toContainText('1 widget changed since');
  const then = page.getByRole('group', { name: 'Before the meeting, read only' });
  await expect(then).toBeFocused();
  await expect(then).toContainText('Against target');
  await expect(then.getByText('Changed since')).toHaveCount(1);
  // In a narrow window the panel is over the page, but not over the way back.
  await page.setViewportSize({ width: 720, height: 800 });
  await earlier.getByRole('button', { name: 'Restore' }).click({ trial: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  // It is there to look at: nothing in it can be changed.
  await expect(page.locator('.db-board')).toHaveCount(0);
  await page.keyboard.press('Delete');
  await page.keyboard.press('Escape');
  await expect(earlier).toHaveCount(0);
  await expect(chart).toContainText('Something else');
  expect(read('revenue-by-month').title).toBe('Something else');

  await kept.click();
  await earlier.getByRole('button', { name: 'Restore' }).click();
  await expect(chart).toContainText('Against target');
  await expect.poll(() => read('revenue-by-month').title).toBe('Against target');
  await expect(list.getByRole('button', { name: /^Before restoring/ })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect.poll(() => read('revenue-by-month').title).toBe('Something else');
});

test('an exploration leaves the dashboard alone until it is used', async ({ page }) => {
  await open(page);
  await show(page, 'Explorations');
  await panel(page, 'Explorations').getByRole('textbox').fill('Bolder');
  await panel(page, 'Explorations').getByRole('button', { name: 'Start' }).click();
  const bar = page.getByRole('region', { name: 'Exploration', exact: true });
  await expect(bar).toBeVisible();
  await expect(page).toHaveTitle('Bolder');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  const COPY = `${PATH}/drafts/bolder.dash`;
  await widget(page, 'revenue-by-month').getByRole('heading').dblclick();
  await page.keyboard.type('Bolder title');
  await page.keyboard.press('Enter');
  await expect.poll(() => read('revenue-by-month', COPY).title).toBe('Bolder title');
  expect(read('revenue-by-month').title).toBe('Against target');

  await bar.getByRole('button', { name: 'Use this' }).click();
  await expect(page).toHaveTitle('Harbour shops');
  const list = panel(page, 'Explorations');
  await expect(list).toContainText('The exploration is in the dashboard.');
  await expect.poll(() => read('revenue-by-month').title).toBe('Bolder title');
  await list.getByRole('button', { name: 'Take it back' }).click();
  await expect.poll(() => read('revenue-by-month').title).toBe('Against target');
  await list.getByRole('button', { name: 'Delete Bolder' }).click();
  await expect.poll(() => existsSync(join(engine.root, COPY))).toBe(false);
  await expect(page.getByText(/^Exploration deleted\./)).toBeVisible();
});

test('writing passes axe, in both themes', async ({ page }) => {
  await open(page);
  await widget(page, 'headline').dblclick();
  await expect(words(page)).toBeFocused();
  for (const colorScheme of ['light', 'dark'] as const) {
    await themed(page, colorScheme);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
});
