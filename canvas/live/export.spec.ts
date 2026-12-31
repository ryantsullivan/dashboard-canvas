// A dashboard saved as one HTML file, which is then opened from the disk: it has to show what the canvas shows.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { CHART_PAGES, CHART_WIDGETS, WIDGETS } from '../alone/shops';
import { writeShops } from './harbour';
import { heard, onMark } from './marks';
import { eachWithAnEngine, engine } from './started';
import { themed } from './themed';

eachWithAnEngine();

/** What went wrong in the file that a test opened. */
let problems: string[];
test.beforeEach(() => void (problems = []));
test.afterEach(() => expect(problems).toEqual([]));

const PATH = 'reports/shops.dash';
const FILE = 'build/reports/shops.html';
const saving = (page: Page) => page.getByRole('dialog', { name: 'Save as an HTML file' });

async function open(page: Page, more?: Parameters<typeof writeShops>[2]) {
  writeShops(engine.root, PATH, more);
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(page.locator('[data-widget="revenue"] .db-big')).toHaveText(/[$€]/);
}

async function toSave(page: Page) {
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: 'HTML file' }).click();
  // A median takes hundreds of answers, which a debug build is slow at.
  await expect(saving(page).getByRole('status')).toContainText('It opens in any browser', {
    timeout: 60_000,
  });
}

/** Saves it, and opens the file where nothing can be reached. */
async function save(page: Page, browser: Browser): Promise<Page> {
  const download = page.waitForEvent('download');
  await saving(page).getByRole('button', { name: 'Save' }).click();
  expect((await download).suggestedFilename()).toBe('shops.html');
  await expect(page.getByRole('heading', { name: 'The HTML file is ready.' })).toBeVisible();
  // In a window of its own, since a browser gives one that is behind another few turns.
  const file = await (await browser.newContext()).newPage();
  file.on('pageerror', (error) => problems.push(error.stack ?? String(error)));
  file.on('console', (said) => said.type() === 'error' && problems.push(said.text()));
  file.on('request', (asked) => {
    if (!/^(file|data|blob):/.test(asked.url())) problems.push(`It asked for ${asked.url()}`);
  });
  await file.goto(pathToFileURL(join(engine.root, FILE)).href);
  await expect(file.getByRole('main')).toBeVisible();
  return file;
}

/** Everything that the widgets say, once no number is on its way. */
async function said(page: Page): Promise<Record<string, string>> {
  await page.waitForTimeout(250);
  return page
    .locator('[data-widget]')
    .evaluateAll((all) =>
      Object.fromEntries(
        all.map((one) => [
          (one as HTMLElement).dataset.widget!,
          (one.querySelector('.db-shown') as HTMLElement).innerText,
        ]),
      ),
    );
}
const alike = async (canvas: Page, file: Page) =>
  expect(await said(file)).toEqual(await said(canvas));

test('the file shows what the canvas shows, after every click and filter', async ({
  page,
  browser,
}) => {
  await open(page, {
    lines: 'currency EUR\n',
    pages: { notes: { title: 'Notes', order: 3 }, empty: { title: 'Empty', order: 4 } },
    widgets: {
      // What is wrong in the canvas is wrong in the file, in the same words.
      wrong: {
        ...{ page: 'shops', place: { x: 0, y: 40, w: 24, h: 8 } },
        ...{ type: 'data', sentence: 'Show Luck as a big number' },
      },
      words: {
        ...{ page: 'notes', place: { x: 0, y: 0, w: 24, h: 8 } },
        ...{ type: 'words', words: 'It was {revenue} and {luck}.' },
      },
    },
  });
  await toSave(page);
  const file = await save(page, browser);
  await expect(file).toHaveTitle('Harbour shops');
  await expect(file.locator('[data-widget="revenue"] .db-big')).toHaveText(/^€/);
  // Only what shows data has a card, in both.
  for (const where of [page, file])
    for (const [id, hasCard] of Object.entries({ region: false, headline: false, revenue: true })) {
      const card = where.locator(`[data-widget="${id}"]`);
      const clear = 'rgba(0, 0, 0, 0)';
      if (hasCard) await expect(card).not.toHaveCSS('background-color', clear);
      else await expect(card).toHaveCSS('background-color', clear);
    }
  await alike(page, file);

  /** The same press in both. */
  const both = async (press: (where: Page) => Promise<void>) => {
    for (const where of [page, file]) await press(where);
    await alike(page, file);
  };
  const cell = (where: Page, id: string, name: string) =>
    where.locator(`[data-widget="${id}"]`).getByRole('button', { name, exact: true });
  const before = await said(file);
  await both((where) => cell(where, 'regions', 'North').click());
  expect(await said(file)).not.toEqual(before);
  // It opens into its shops.
  await both((where) => cell(where, 'regions', 'North').click());
  await expect(cell(file, 'regions', 'Harbour')).toBeVisible();
  await both((where) => cell(where, 'regions', 'Harbour').click());
  await both((where) => cell(where, 'months', 'Mar 2026').click());
  await both((where) => where.keyboard.press('Escape'));
  await both((where) =>
    where
      .getByRole('button', { name: /^Clear/ })
      .first()
      .click(),
  );
  await both((where) => cell(where, 'region', 'East').click());
  for (const name of ['Last 28 days', 'Last month', 'This quarter', 'All dates'])
    await both(async (where) => {
      await where.locator('[data-widget="dates"] button').first().click();
      await where.getByRole('button', { name, exact: true }).click();
      await where.keyboard.press('Escape');
    });
  await both(async (where) => {
    await where.locator('[data-widget="shop"] button').first().click();
    await where.getByRole('checkbox', { name: 'Station' }).first().check();
    await where.keyboard.press('Escape');
  });

  // The other page, with an order of the reader's own.
  await page.locator('.db-page-open', { hasText: 'Shop by shop' }).click();
  await file.getByRole('link', { name: 'Shop by shop' }).click();
  await alike(page, file);
  await both((where) =>
    where
      .locator('[data-widget="size-of-shops"]')
      .getByRole('button', { name: /^Margin/ })
      .click(),
  );
  await expect(file.locator('[data-widget="wrong"]')).toContainText('Luck');
  for (const name of ['Notes', 'Empty']) {
    await page.locator('.db-page-open', { hasText: name }).click();
    await file.getByRole('link', { name }).click();
    await alike(page, file);
  }
  await expect(file.getByText('Nothing is on this page.')).toBeVisible();
});

test('what is worked out for each shop is in the file, and so are the busy ones alone', async ({
  page,
  browser,
}) => {
  // Each of the two has hundreds of answers in the file.
  test.slow();
  const on = (y: number, sentence: string) => ({
    ...{ page: 'overview', place: { x: 0, y, w: 24, h: 8 } },
    ...{ type: 'data', sentence },
  });
  await open(page, {
    widgets: {
      each: on(60, 'Show Revenue (average per Shop) as a big number'),
      busy: on(68, 'Show Revenue by Region as a table for Shop with Orders over 5000'),
    },
  });
  await toSave(page);
  const file = await save(page, browser);
  await expect(file.locator('[data-widget="each"] .db-big')).toHaveText(/^\$/);
  await expect(file.locator('[data-widget="busy"] tbody tr').first()).toContainText('$');
  await alike(page, file);
  const before = await said(file);
  const press = (where: Page, name: string) =>
    where.locator('[data-widget="region"]').getByRole('button', { name, exact: true }).click();
  for (const where of [page, file]) await press(where, 'North');
  await alike(page, file);
  const now = await said(file);
  expect(now.each).not.toBe(before.each);
  expect(now.busy).not.toBe(before.busy);
  // Two regions together were not saved, and nothing is made up from the averages of each.
  await press(file, 'East');
  await expect(file.locator('[data-widget="each"]')).toContainText('needs the rows');
});

test('the charts of the file are those of the canvas, and a click on them does the same', async ({
  page,
  browser,
}) => {
  // It goes through every point of every chart, in both.
  test.setTimeout(120_000);
  await open(page, { pages: CHART_PAGES, widgets: CHART_WIDGETS, first: 'overview' });
  await toSave(page);
  const file = await save(page, browser);
  // The two are not of one width, so what stands along the axes differs, and the numbers do not.
  const numbers = async (where: Page) => {
    await where.waitForTimeout(250);
    const all: Record<string, unknown> = {};
    for (const one of await where.locator('[data-widget]').all()) {
      const id = (await one.getAttribute('data-widget'))!;
      const isChart = await one.locator('.dc-chart-picture').count();
      all[id] = isChart ? await heard(where, id) : await one.locator('.db-shown').innerText();
    }
    return all;
  };
  const same = async () => expect(await numbers(file)).toEqual(await numbers(page));
  for (const name of ['Every chart', 'Charts']) {
    await page.locator('.db-page-open', { hasText: name }).click();
    await file.getByRole('link', { name }).click();
    await expect(file.locator('.dc-chart-svg').first()).toBeVisible();
    await same();
  }
  for (const [id, label] of [
    ['chart-months', 'Mar 2026'],
    // The words of the widget that was picked last lie over the first bars.
    ['chart-target', 'Bridge'],
  ] as const) {
    for (const where of [page, file]) await onMark(where, id, label);
    await same();
  }
});

test('the file is small, has no rows, and leaves out what nobody sees', async ({
  page,
  browser,
}) => {
  await open(page, {
    widgets: { note: { page: 'overview', type: 'words', words: 'Hi', secret: 'xyzzy' } },
  });
  await toSave(page);
  const file = await save(page, browser);
  // The page itself has a mark of 2 MB.
  expect(statSync(join(engine.root, FILE)).size).toBeLessThan(2_000_000);
  expect(readFileSync(join(engine.root, 'build/.gitignore'), 'utf8')).toBe('*\n');
  const content = await file.evaluate(async () => {
    const packed = document.querySelector('[data-part="content"]')!.textContent;
    const bytes = Uint8Array.from(atob(packed), (letter) => letter.charCodeAt(0));
    return new Response(
      new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')),
    ).text();
  });
  expect(content).toContain('Shop by shop');
  expect(content).not.toContain('xyzzy');
  await expect(file.locator('[data-part="rows"]')).toHaveCount(0);
  // Without rows there is no menu for them.
  await file.locator('[data-widget="revenue"]').click({ button: 'right' });
  await expect(file.getByRole('menu')).toHaveCount(0);
});

test('rows go in only when they are ticked, and then show behind their numbers', async ({
  page,
  browser,
}) => {
  await open(page);
  await toSave(page);
  const size = () => saving(page).getByRole('status').textContent();
  const before = await size();
  await saving(page).getByRole('button', { name: 'Add rows' }).click();
  await saving(page)
    .getByRole('checkbox', { name: /^Sales/ })
    .check();
  expect(await size()).not.toBe(before);
  await saving(page).getByRole('checkbox', { name: 'Cost' }).uncheck();
  const file = await save(page, browser);
  const show = async (where: Page) => {
    await where
      .locator('[data-widget="regions"]')
      .getByRole('button', { name: 'North', exact: true })
      .click({ button: 'right' });
    await where.getByRole('menuitem', { name: 'Show rows' }).click();
  };
  await show(page);
  await show(file);
  const rows = (where: Page) => where.getByRole('region', { name: 'Rows', exact: true });
  await expect(rows(file).locator('tbody tr').first()).toBeVisible();
  const columns = await rows(file).locator('thead').innerText();
  expect(columns).toContain('Revenue');
  expect(columns).not.toContain('Cost');
  expect(await rows(file).locator('tbody tr').count()).toBe(
    await rows(page).locator('tbody tr').count(),
  );
  // A number of a table that was not ticked has none.
  await file.keyboard.press('Escape');
  await expect(rows(file)).toBeHidden();
  await file.locator('[data-widget="shop"]').click({ button: 'right' });
  await expect(file.getByRole('menuitem', { name: 'Show rows' })).toBeDisabled();
});

test('a median is there where it was saved, and says so where it was not', async ({
  page,
  browser,
}) => {
  await open(page, {
    lines: 'middle = MEDIAN(Sales[Revenue]) "Middle sale" currency\n',
    widgets: {
      middle: {
        page: 'shops',
        place: { x: 0, y: 40, w: 24, h: 20 },
        type: 'data',
        sentence: 'Show Middle sale by Region as a table',
      },
      kinds: {
        page: 'shops',
        place: { x: 24, y: 40, w: 24, h: 4 },
        type: 'filter',
        sentence: 'Filter by Region as buttons',
      },
    },
  });
  await page.locator('.db-page-open', { hasText: 'Shop by shop' }).click();
  await expect(page.locator('[data-widget="middle"] tbody tr')).toHaveCount(4);
  await toSave(page);
  const file = await save(page, browser);
  await file.getByRole('link', { name: 'Shop by shop' }).click();
  await alike(page, file);
  for (const where of [page, file])
    await where
      .locator('[data-widget="kinds"]')
      .getByRole('button', { name: 'East', exact: true })
      .click();
  await alike(page, file);
});

test('what leaves out a filter or the clicks does so in the file too', async ({
  page,
  browser,
}) => {
  const small = (x: number, y: number) => ({ page: 'overview', place: { x, y, w: 12, h: 6 } });
  await open(page, {
    lines: 'middle = MEDIAN(Sales[Revenue]) "Middle sale" currency\n',
    widgets: {
      // This filter is on when the page opens.
      region: {
        ...{ page: 'overview', place: { x: 16, y: 0, w: 20, h: 4 }, type: 'filter' },
        ...{ sentence: 'Filter by Region as buttons', start: ['North'] },
      },
      all: {
        ...small(0, 40),
        type: 'data',
        sentence: 'Show Margin as a big number',
        ignores: ['Shops[Region]'],
      },
      late: {
        ...{ page: 'overview', place: { x: 0, y: 60, w: 48, h: 14 }, type: 'data' },
        sentence: 'Show Revenue and Target by Month (latest first) as a table',
        'chart.shade.rules': ['Revenue below 150000 danger', 'Revenue below Target warning'],
      },
      limits: {
        ...{ page: 'overview', place: { x: 0, y: 46, w: 48, h: 14 }, type: 'data' },
        sentence: 'Show Revenue, Target and Margin by Shop as a table',
        'chart.shade.rules': ['Revenue below 100000 danger', 'Margin above 35% success'],
      },
      still: {
        ...small(12, 40),
        type: 'data',
        sentence: 'Show Orders as a big number',
        ignores: ['clicks'],
      },
      both: {
        ...small(24, 40),
        ...{ type: 'data', sentence: 'Show Revenue as a big number' },
        ignores: ['Shops[Region]', 'clicks'],
      },
      // It cannot be added up, and still follows the dates that are on as well.
      middle: {
        ...small(0, 46),
        ...{ type: 'data', sentence: 'Show Middle sale as a big number' },
        ignores: ['Shops[Region]'],
      },
      words: {
        ...small(36, 40),
        type: 'words',
        words: 'All {revenue}.',
        ignores: ['Shops[Region]'],
      },
    },
  });
  await toSave(page);
  const file = await save(page, browser);
  await alike(page, file);
  const both = async (press: (where: Page) => Promise<void>) => {
    for (const where of [page, file]) await press(where);
    await alike(page, file);
  };
  const press = (id: string, name: string) => (where: Page) =>
    where.locator(`[data-widget="${id}"]`).getByRole('button', { name, exact: true }).click();
  const before = await said(file);
  expect(before.limits).toContain(', Below $100,000');
  expect(before.late).toContain('Jun 2026 is not complete');
  expect(before.limits).toContain(', Above 35.0%');
  await both(press('region', 'East'));
  expect((await said(file)).middle).toBe(before.middle);
  await both(press('months', 'Mar 2026'));
  await both(press('region', 'East'));
  const after = await said(file);
  expect(after.both).toBe(before.both);
  expect(after.words).not.toBe(before.words);
});

test('the screen and the file pass axe in both themes, and fit a narrow window', async ({
  page,
  browser,
}) => {
  await open(page);
  await toSave(page);
  await saving(page).getByRole('button', { name: 'Add rows' }).click();
  await saving(page)
    .getByRole('checkbox', { name: /^Sales/ })
    .check();
  const passes = async (where: Page) => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await themed(where, colorScheme);
      expect((await new AxeBuilder({ page: where }).analyze()).violations).toEqual([]);
    }
  };
  await passes(page);
  const file = await save(page, browser);
  // Axe takes scripts of its own, which the file would not run in another frame.
  await passes(file);
  for (const width of [1024, 600, 400]) {
    await file.setViewportSize({ width, height: 800 });
    await said(file);
    const over = () => document.documentElement.scrollWidth - document.documentElement.clientWidth;
    expect(await file.evaluate(over)).toBe(0);
  }
});

test('nothing is saved while the data changes, and the screen says why', async ({ page }) => {
  await open(page);
  await page.route('**/api/dashboard/export/look', async (route) => {
    writeFileSync(join(engine.root, 'data/shops.csv'), 'Shop,Region\nHarbour,North\n');
    await route.continue();
  });
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: 'HTML file' }).click();
  await expect(saving(page).getByRole('status')).toHaveText(
    'The data has just changed. Try again in a moment.',
  );
  await expect(saving(page).getByRole('button', { name: 'Save' })).toBeDisabled();
  expect(existsSync(join(engine.root, FILE))).toBe(false);
  await page.keyboard.press('Escape');
  await expect(saving(page)).toBeHidden();
});

/** Drags the first number under the others, and saves a copy with that. */
async function changeAndCopy(file: Page): Promise<string> {
  await file.getByRole('button', { name: 'Rearrange' }).click();
  const revenue = file.locator('[data-widget="revenue"]');
  const box = (await revenue.boundingBox())!;
  await file.mouse.move(box.x + 20, box.y + 20);
  await file.mouse.down();
  await file.mouse.move(box.x + 60, box.y + 460, { steps: 8 });
  await file.mouse.up();
  await expect(file.getByText('Not saved in a copy yet')).toBeVisible();
  await file.getByRole('button', { name: 'Done' }).click();
  expect((await revenue.boundingBox())!.y).toBeGreaterThan(box.y + 100);
  await file.getByRole('button', { name: 'Save a copy' }).click();
  const ask = file.getByRole('dialog', { name: 'Save a copy' });
  await expect(ask.getByLabel('Your name')).toBeFocused();
  await ask.getByLabel('Your name').fill('Ana');
  await ask.getByLabel('What is better this way').fill('Regions first');
  const download = file.waitForEvent('download');
  await ask.getByRole('button', { name: 'Save' }).click();
  expect((await download).suggestedFilename()).toBe('shops (changed).html');
  await expect(ask).toBeHidden();
  const copy = join(engine.root, 'build/reports/shops (changed).html');
  await (await download).saveAs(copy);
  return copy;
}

async function takeIn(page: Page, file: string) {
  await page.getByRole('button', { name: 'More for the review' }).click();
  await page.getByRole('menuitem', { name: 'Take in a changed copy' }).click();
  const dialog = page.getByRole('dialog', { name: 'Take in a changed copy' });
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: 'Choose a file' }).click();
  await (await chooser).setFiles(file);
  return dialog;
}

test('a reader rearranges the file, and the copy comes back as suggestions', async ({
  page,
  browser,
}) => {
  await open(page);
  const before = (await page.locator('[data-widget="revenue"]').boundingBox())!;
  await toSave(page);
  const file = await save(page, browser);
  await file.getByRole('button', { name: 'Rearrange' }).click();
  expect((await new AxeBuilder({ page: file }).analyze()).violations).toEqual([]);
  // A reader deletes nothing.
  await file.locator('[data-widget="profit"]').click({ button: 'right' });
  await expect(file.getByRole('menuitem', { name: 'Swap' })).toBeVisible();
  for (const name of ['Delete', 'Duplicate', 'Lock'])
    await expect(file.getByRole('menuitem', { name })).toHaveCount(0);
  await file.keyboard.press('Escape');
  await file.locator('[data-widget="profit"]').focus();
  await file.keyboard.press('Delete');
  await expect(file.locator('[data-widget="profit"]')).toBeVisible();
  await file.keyboard.press('Control+ArrowDown');
  await file.getByRole('button', { name: 'Put back' }).click();
  await expect(file.getByText(/^Saved/)).toBeVisible();
  await file.getByRole('button', { name: 'Done' }).click();

  const path = await changeAndCopy(file);
  await expect(file.getByText(/^Changed by Ana/)).toBeVisible();
  // The copy is a file like the first one, and works like it.
  const copy = await (await browser.newContext()).newPage();
  copy.on('pageerror', (error) => problems.push(error.stack ?? String(error)));
  copy.on('console', (said) => said.type() === 'error' && problems.push(said.text()));
  await copy.goto(pathToFileURL(path).href);
  await expect(copy.getByText(/^Changed by Ana/)).toBeVisible();
  await alike(file, copy);
  const at = (where: Page) => where.locator('[data-widget="revenue"]').boundingBox();
  expect(await at(copy)).toEqual(await at(file));
  await copy
    .locator('[data-widget="region"]')
    .getByRole('button', { name: 'East', exact: true })
    .click();
  await expect(copy.locator('[data-widget="revenue"]')).toContainText('$');

  // Nothing moves here before somebody accepts it.
  const dialog = await takeIn(page, path);
  await expect(dialog.getByRole('status')).toContainText('Ana moved 1 widget. Look under Review');
  await dialog.getByRole('button', { name: 'Done' }).click();
  expect((await page.locator('[data-widget="revenue"]').boundingBox())!.y).toBe(before.y);
  await page.getByRole('button', { name: /^Review/ }).click();
  await expect(page.getByText('Regions first')).toBeVisible();
  await expect(page.locator('.db-review').getByText('Ana', { exact: true })).toBeVisible();
  // The page can show it before that, and a press on the page goes back.
  const y = async () => (await page.locator('[data-widget="revenue"]').boundingBox())!.y;
  const now = await y();
  await page.getByRole('button', { name: 'Show it this way' }).click();
  await expect.poll(y).toBeGreaterThan(now + 100);
  await expect(page.locator('.db-outline')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.locator('[data-widget="revenue"]').click({ position: { x: 60, y: 12 } });
  // It may have scrolled a little to show what moved.
  await expect.poll(y).toBeLessThan(now + 50);
  await expect(page.getByRole('button', { name: 'Show it this way' })).toBeVisible();
  const again = await takeIn(page, path);
  await expect(again.getByRole('status')).toHaveText('These changes are here already.');
  await again.getByRole('button', { name: 'Done' }).click();
  await page
    .getByRole('region', { name: 'Go through the suggestions' })
    .getByText('Accept')
    .click();
  await expect
    .poll(async () => (await page.locator('[data-widget="revenue"]').boundingBox())!.y)
    .toBeGreaterThan(before.y + 100);
});

test('a file with the switch off stays as it is, and other files are refused', async ({
  page,
  browser,
}) => {
  await open(page);
  await toSave(page);
  await saving(page).getByRole('checkbox', { name: 'Readers can rearrange it' }).uncheck();
  const file = await save(page, browser);
  await expect(file.getByRole('button', { name: 'Rearrange' })).toHaveCount(0);
  const unchanged = await takeIn(page, join(engine.root, FILE));
  await expect(unchanged.getByRole('alert')).toContainText('Nobody moved anything');
  const chooser = page.waitForEvent('filechooser');
  await unchanged.getByRole('button', { name: 'Choose a file' }).click();
  const other = join(engine.root, 'other.html');
  writeFileSync(other, '<!doctype html><p>Hello</p>');
  await (await chooser).setFiles(other);
  await expect(unchanged.getByRole('alert')).toContainText('This is not a dashboard');
});

test('a shop with two tags counts under both, on the page and in the file, and both say so', async ({
  page,
  browser,
}) => {
  const at = (x: number, y: number) => ({ page: 'tags', place: { x, y, w: 16, h: 14 } });
  const show = (x: number, y: number, sentence: string, more = {}) => ({
    ...at(x, y),
    ...{ type: 'data', sentence, ...more },
  });
  mkdirSync(join(engine.root, 'data'), { recursive: true });
  const tags = 'Shop,Tag\nHarbour,Old\nHarbour,Large\nStation,Old\nNowhere,New\n';
  writeFileSync(join(engine.root, 'data/tags.csv'), tags);
  await open(page, {
    lines:
      'table Tags from tags.csv\nlink Tags[Shop] <-> Shops[Shop]\n' +
      'by_tag = SUM(revenue BY Tags[Tag]) "Every tag" currency\n',
    pages: { tags: { title: 'Tags', order: 3 } },
    widgets: {
      tag: { ...at(0, 0), type: 'filter', sentence: 'Filter by Tag as buttons' },
      // How many steps an axis has goes by its room, so the values are compared.
      bars: show(16, 0, 'Show Revenue by Tag as bars', {
        ...{ 'chart.value.show': false, 'chart.labels.show': 'all' },
      }),
      ring: show(32, 0, 'Show Revenue by Tag as a doughnut', { 'chart.pie.middle': 'total' }),
      stack: show(0, 14, 'Show Revenue by Region and Tag as stacked columns', {
        ...{ 'chart.value.show': false },
      }),
      table: show(16, 14, 'Show Revenue and Orders by Tag as a table'),
      each: show(32, 14, 'Show Every tag as a big number'),
      region: show(0, 28, 'Show Revenue by Region as a table'),
      plain: show(16, 28, 'Show Revenue as a big number'),
    },
  });
  const note = 'Parts overlap, so they do not add up to the total';
  const widget = (where: Page, id: string) => where.locator(`[data-widget="${id}"]`);
  await page.locator('.db-page-open', { hasText: 'Tags' }).click();
  for (const id of ['bars', 'ring', 'stack', 'table'])
    await expect(widget(page, id)).toContainText(note);
  await expect(widget(page, 'each')).toContainText('Some rows count more than once');
  for (const id of ['region', 'plain']) await expect(widget(page, id)).not.toContainText(note);
  if (process.env.SHOTS)
    await page.screenshot({ path: `${process.env.SHOTS}/tags.png`, fullPage: true });

  await toSave(page);
  const file = await save(page, browser);
  await file.getByRole('link', { name: 'Tags' }).click();
  await alike(page, file);
  const before = await said(file);
  const press = async (id: string, name: string) => {
    for (const where of [page, file])
      await widget(where, id).getByRole('button', { name, exact: true }).click();
    await alike(page, file);
  };
  await press('tag', 'Old');
  expect((await said(file)).region).not.toEqual(before.region);
  if (process.env.SHOTS)
    await page.screenshot({ path: `${process.env.SHOTS}/tags-old.png`, fullPage: true });
  await press('tag', 'Old');
  expect(await said(file)).toEqual(before);
  await press('table', 'Large');
  expect((await said(file)).plain).not.toEqual(before.plain);
});

test('a filter offers everything beside a number that counts only some, and the file says the same words', async ({
  page,
  browser,
}) => {
  await open(page, {
    lines: 'north = SUM(Sales[Revenue] WHERE Shops[Region] = "North") "North alone" currency\n',
    widgets: {
      revenue: { ...WIDGETS.revenue, sentence: 'Show North alone as a big number' },
      headline: {
        ...WIDGETS.headline,
        look: 'answer',
        words:
          'Sales are {IF(gap < 0, "behind", IF(gap = 0, "on", "ahead of"))} target by {ABS(gap)}.\n' +
          'The least came from {LOWEST(Shops[Shop], revenue, 2)}, and {HIGHEST(Calendar[Month], margin)} had the best margin.',
        ignores: ['clicks'],
      },
      regions: { ...WIDGETS.regions, words: '{HIGHEST(Shops[Region], revenue)} sold the most.' },
      months: { ...WIDGETS.months, words: 'The best month was {HIGHEST(Calendar[Month], gap)}.' },
    },
  });
  const region = (where: Page, name: string) =>
    where.locator('[data-widget="region"]').getByRole('button', { name, exact: true });
  await expect(region(page, 'South')).toBeVisible();
  await toSave(page);
  const file = await save(page, browser);
  await alike(page, file);
  const both = async (press: (where: Page) => Promise<void>) => {
    for (const where of [page, file]) await press(where);
    await alike(page, file);
  };
  const before = await said(file);
  expect(before.headline).toMatch(/^Sales are (behind|on|ahead of) target by \$/);
  await both((where) => region(where, 'South').click());
  const south = await said(file);
  expect(south.headline).not.toBe(before.headline);
  // With one region there is no highest. The months go on.
  expect(south.regions).toContain('Nothing to say for what is picked.');
  expect(south.months).toMatch(/The best month was \w+ 2026\./);
  await both((where) =>
    where.locator('[data-widget="months"]').getByRole('button', { name: 'Mar 2026' }).click(),
  );
  expect((await said(file)).headline).toBe(south.headline);
});
