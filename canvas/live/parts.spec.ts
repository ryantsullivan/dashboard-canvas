// Changing a chart by clicking its parts, and by searching for a setting: B11 and B12, with the mouse and the keys.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { CHART_PAGES, CHART_WIDGETS } from '../alone/shops';
import { writeShops } from './harbour';
import { chart, onMark } from './marks';
import { eachWithAnEngine, engine } from './started';
import { themed } from './themed';

eachWithAnEngine();

const PATH = 'reports/charts.dash';
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);
const settings = (page: Page) => page.getByRole('dialog', { name: /, settings$/ });
const tool = (page: Page) =>
  page.getByRole('toolbar', { name: 'Selection' }).getByRole('button', { name: 'Chart settings' });
/** What a chart writes in its picture. */
const words = (page: Page, id: string) => chart(page, id).locator('svg text').allTextContents();
/** What the file has under `chart` for a widget. */
async function saved(id: string): Promise<Record<string, Record<string, unknown>> | undefined> {
  const file = join(engine.root, PATH, 'widgets', `${id}.json`);
  return JSON.parse(await readFile(file, 'utf8')).chart;
}
let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

async function open(page: Page) {
  writeShops(engine.root, PATH, { pages: CHART_PAGES, widgets: CHART_WIDGETS });
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(widget(page, 'chart-revenue').locator('.db-big')).toHaveText('$10.28M');
}

const select = async (page: Page, id: string, add = false) => {
  await widget(page, id)
    .locator('h2')
    .click(add ? { modifiers: ['Shift'] } : {});
  await expect(widget(page, id)).toHaveAttribute('data-selected');
};

/** Clicks where the picture writes these words. */
async function clickWords(page: Page, id: string, text: string, button?: 'right') {
  const written = chart(page, id).locator('svg text', { hasText: text }).first();
  // A page that just opened can draw it once more, and then these words are new ones.
  let box: Awaited<ReturnType<typeof written.boundingBox>> = null;
  await expect.poll(async () => (box = await written.boundingBox())).not.toBeNull();
  const { x, y, width, height } = box!;
  await page.mouse.click(x + width / 2, y + height / 2, { button });
}

test('a click on an axis shows its few settings, and what is typed shows at once', async ({
  page,
}) => {
  await open(page);
  // The first click on a chart selects it, and does no more.
  await clickWords(page, 'chart-regions', '$200K');
  await expect(widget(page, 'chart-regions')).toHaveAttribute('data-selected');
  await expect(settings(page)).toHaveCount(0);
  await clickWords(page, 'chart-regions', '$200K');
  await expect(settings(page)).toHaveAccessibleName('Value axis, settings');

  const top = settings(page).getByLabel('Top end');
  await top.fill('1,000,000');
  await top.press('Enter');
  await expect
    .poll(() => words(page, 'chart-regions'))
    .toContainEqual(expect.stringMatching(/^\$1\.0+M$/));
  // An end that is not above the other one is no end.
  await settings(page).getByLabel('Bottom end').fill('2000000');
  await expect(settings(page).getByLabel('Bottom end')).toHaveAttribute('aria-invalid', 'true');
  await settings(page).getByLabel('Bottom end').press('Escape');
  await expect(settings(page)).toBeVisible();
  await settings(page).getByLabel('Axis title').fill('Sold');
  await settings(page).getByLabel('Axis title').press('Enter');
  await expect.poll(() => words(page, 'chart-regions')).toContain('Sold');
  await expect
    .poll(async () => (await saved('chart-regions'))?.value)
    .toEqual({ max: 1_000_000, title: 'Sold' });

  await settings(page).getByRole('button', { name: 'Reset' }).click();
  await expect.poll(() => words(page, 'chart-regions')).not.toContain('Sold');
  await expect(settings(page).getByRole('button', { name: 'Reset' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(settings(page)).toHaveCount(0);
  await expect(widget(page, 'chart-regions')).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect.poll(() => words(page, 'chart-regions')).toContain('Sold');
});

test('the average and the highest are added by hand, with words of their own', async ({ page }) => {
  await open(page);
  await select(page, 'chart-target');
  await tool(page).click();
  const add = settings(page).getByRole('button', { name: 'Line or callout' });
  await add.click();
  await page.getByRole('menuitem', { name: /^Average line, \$/ }).click();
  await expect.poll(async () => (await words(page, 'chart-target')).join()).toMatch(/Average \$/);
  await add.click();
  // What is there already is not offered twice.
  await expect(page.getByRole('menuitem', { name: /^Average line/ })).toBeDisabled();
  await page.getByRole('menuitem', { name: /^Highest, Market Square/ }).click();
  await settings(page).getByLabel('Words of Highest').fill('Our best shop');
  await settings(page).getByLabel('Words of Highest').press('Enter');
  await expect.poll(() => words(page, 'chart-target')).toContain('Our best shop');
  await expect
    .poll(async () => (await saved('chart-target'))?.marks)
    .toEqual({ average: 'line average', highest: 'callout highest "Our best shop"' });

  await add.click();
  await page.getByRole('menuitem', { name: 'Line at a number' }).click();
  const at = settings(page).getByLabel('Number of the line');
  await at.fill('1200000');
  await at.press('Enter');
  await expect.poll(async () => (await saved('chart-target'))?.marks?.line).toBe('line 1200000');
  await settings(page).getByRole('button', { name: 'Remove Average line' }).click();
  await expect.poll(async () => (await saved('chart-target'))?.marks?.average).toBeUndefined();
});

test('the menu of a bar has a callout and a subtotal, and a click on it still picks', async ({
  page,
}) => {
  await open(page);
  await onMark(page, 'chart-steps', 'Station', { button: 'right' });
  await page.getByRole('menuitemcheckbox', { name: 'Subtotal here' }).click();
  await expect.poll(async () => (await saved('chart-steps'))?.marks).toBeTruthy();
  await onMark(page, 'chart-steps', 'Station', { button: 'right' });
  await page.getByRole('menuitemcheckbox', { name: 'Callout' }).click();
  await expect
    .poll(async () => (await words(page, 'chart-steps')).some((one) => /^Station: /.test(one)))
    .toBe(true);
  // Chosen again, it goes.
  await onMark(page, 'chart-steps', 'Station', { button: 'right' });
  await expect(page.getByRole('menuitemcheckbox', { name: /^Subtotal here/ })).toBeVisible();
  await page.getByRole('menuitemcheckbox', { name: /^Callout/ }).click();
  await expect
    .poll(async () => Object.keys((await saved('chart-steps'))?.marks ?? {}))
    .toEqual(['subtotal']);
  await onMark(page, 'chart-steps', 'Station', { button: 'right' });
  await page.getByRole('menuitem', { name: 'Step settings' }).click();
  await settings(page).getByRole('switch', { name: 'Pick out' }).click();
  await expect.poll(async () => (await saved('chart-steps'))?.highlight).toHaveLength(1);
  await page.keyboard.press('Escape');

  await onMark(page, 'chart-steps', 'Station');
  await expect(settings(page)).toHaveCount(0);
  await expect(page.locator('.db-top')).toContainText('Station');
});

test('the menu of a bar compares it with another one', async ({ page }) => {
  await open(page);
  await page.locator('.db-page-open', { hasText: 'Every chart' }).click();
  const id = 'kind-arrow-two';
  const compare = async (label: string, name: string | RegExp) => {
    await onMark(page, id, label, { button: 'right' });
    await page.getByRole('menuitem', { name: 'Compare with' }).hover();
    await page.getByRole('menuitemcheckbox', { name, exact: true }).click();
  };
  const marks = async () => Object.values((await saved(id))?.marks ?? {});
  await compare('Q2 FY2025', 'First');
  await expect.poll(marks).toHaveLength(1);
  expect((await marks())[0]).toMatch(/^compare first to at .*Q2 FY2025/);
  await expect
    .poll(async () => (await words(page, id)).filter((one) => /^[+−]\d+%$/.test(one)))
    .toHaveLength(1);

  // A click on what the arrow says opens its settings.
  await clickWords(page, id, '%');
  if (!(await settings(page).isVisible())) await clickWords(page, id, '%');
  await expect(settings(page)).toHaveAccessibleName('Arrow, settings');
  await settings(page).getByLabel('What First to Q2 FY2025 says').click();
  await page.getByRole('option', { name: 'Difference' }).click();
  await expect.poll(async () => (await marks())[0]).toMatch(/ as amount$/);
  await page.keyboard.press('Escape');

  // In time it goes forward, whichever of the two was clicked, and chosen again it goes.
  await compare('Q4 FY2024', 'Q1 FY2026');
  await expect.poll(marks).toHaveLength(2);
  expect((await marks())[1]).toMatch(/Q4 FY2024.* to .*Q1 FY2026/);
  await compare('Q1 FY2026', 'Q4 FY2024');
  await expect.poll(marks).toHaveLength(1);
});

test('charts of any kind and size have one scale, which follows the filters', async ({ page }) => {
  await open(page);
  /** Where the axis ends. A larger chart has more steps, so it can write $2.0M for $2M. */
  const axis = async (id: string) => {
    const all = (await words(page, id)).flatMap((one) => /^\$([\d.]+)([KM]?)$/.exec(one) ?? []);
    const [, n, unit] = all.slice(-3);
    return Number(n) * (unit === 'M' ? 1e6 : unit === 'K' ? 1e3 : 1);
  };
  const [a, b] = ['chart-regions', 'chart-target'];
  await expect.poll(() => axis(a)).toBeTruthy();
  const before = [await axis(a), await axis(b)];
  expect(before[0]).not.toBe(before[1]);

  await select(page, a);
  await select(page, b, true);
  await tool(page).click();
  const same = settings(page).getByRole('switch', { name: 'Same scale' });
  await same.click();
  await expect(same).toBeChecked();
  await expect.poll(async () => (await saved(a))?.value).toEqual({ same: 'revenue' });
  await expect.poll(async () => (await saved(b))?.value).toEqual({ same: 'revenue' });
  await expect.poll(() => axis(a)).toBe(before[1]);
  expect(await axis(b)).toBe(before[1]);
  await page.keyboard.press('Escape');

  // Fewer rows: both go down together.
  const west = widget(page, 'chart-region').getByRole('button', { name: 'West' });
  await west.click();
  await expect.poll(() => axis(b)).not.toBe(before[1]);
  await expect.poll(async () => (await axis(a)) === (await axis(b))).toBe(true);
  await west.click();
  await expect.poll(() => axis(a)).toBe(before[1]);

  // An end that is set on one is that of the other too.
  await select(page, a);
  await clickWords(page, a, '$0');
  await settings(page).getByLabel('Top end').fill('4000000');
  await settings(page).getByLabel('Top end').press('Enter');
  await expect.poll(async () => (await saved(b))?.value).toEqual({ same: 'revenue', max: 4e6 });
  await expect.poll(() => axis(b)).toBe(4e6);
  // On one of them it can be switched off again.
  await settings(page).getByRole('switch', { name: 'Same scale' }).click();
  await expect.poll(async () => (await saved(a))?.value).toEqual({ max: 4e6 });
});

test('a setting is found by the words that people have for it', async ({ page }) => {
  await open(page);
  await select(page, 'chart-regions');
  const find = async (typed: string, name: string | RegExp) => {
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Commands' }).fill(typed);
    await page.getByRole('option', { name }).first().click();
  };
  // One that is on or off changes at once.
  await find('stack total', 'Totals');
  await expect.poll(async () => (await saved('chart-regions'))?.labels).toEqual({ totals: true });
  await find('axis minimum', 'Bottom end');
  await expect(settings(page).getByLabel('Bottom end')).toBeVisible();
  await expect(settings(page).getByLabel('Top end')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await find('reference line', 'Line');
  await settings(page).getByRole('button', { name: 'Line' }).click();
  await page.getByRole('menuitem', { name: /^Median line/ }).click();
  await expect
    .poll(async () => (await saved('chart-regions'))?.marks)
    .toEqual({ median: 'line median' });
  await page.keyboard.press('Escape');

  // The way there from the settings themselves.
  await tool(page).click();
  await settings(page).getByRole('button', { name: 'Search all settings' }).click();
  await expect(page.getByRole('combobox', { name: 'Commands' })).toBeFocused();
});

test('several charts change together, as one step to undo', async ({ page }) => {
  await open(page);
  await select(page, 'chart-regions');
  await select(page, 'chart-target', true);
  await tool(page).click();
  await expect(settings(page)).toHaveAccessibleName('2 charts, settings');
  await settings(page).getByRole('button', { name: 'Line or callout' }).click();
  await page.getByRole('menuitem', { name: 'Average line' }).click();
  const both = async () => [
    (await saved('chart-regions'))?.marks,
    (await saved('chart-target'))?.marks,
  ];
  await expect.poll(both).toEqual([{ average: 'line average' }, { average: 'line average' }]);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect.poll(both).toEqual([undefined, undefined]);
});

test('the keys reach the settings, which pass axe in both themes', async ({ page }) => {
  await open(page);
  await widget(page, 'chart-regions').focus();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Commands' }).fill('chart settings');
  await page.keyboard.press('Enter');
  await expect(settings(page)).toBeVisible();
  await expect(settings(page).locator(':focus')).toHaveCount(1);
  for (const colorScheme of ['light', 'dark'] as const) {
    await themed(page, colorScheme);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
});

test('a double-click on a chart that is selected leaves no settings behind', async ({ page }) => {
  await open(page);
  // A bar with nothing in it: the chart opens large.
  await select(page, 'chart-target');
  await chart(page, 'chart-target').locator('[data-entry="0"] [data-at="1"]').dblclick();
  await expect(page.locator('.db-large .dc-chart-picture')).toBeVisible();
  await expect(settings(page)).toHaveCount(0);
  await page.locator('.db-large').getByRole('button', { name: 'Back' }).click();

  // A bar with something in it: that opens in place.
  await page.locator('.db-page-open', { hasText: 'Every chart' }).click();
  await select(page, 'kind-columns');
  await chart(page, 'kind-columns').locator('[data-entry="0"] [data-at="1"]').dblclick();
  await expect(widget(page, 'kind-columns').getByRole('button', { name: /^Close/ })).toBeVisible();
  await expect(page.locator('.db-large')).toHaveCount(0);
  await expect(settings(page)).toHaveCount(0);
});
