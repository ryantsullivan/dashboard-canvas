import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { barProblems } from '../../vendor/canvas-design/plugin/bar-check.mjs';
import type { MadeUp } from '../demo/MadeUp';
import { themed } from '../live/themed';

declare global {
  interface Window {
    dashboard: MadeUp;
  }
}

let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (said) => {
    // The made-up dashboard has no engine to ask about other files.
    if (said.type() === 'error' && !said.text().includes('Failed to load resource'))
      problems.push(said.text());
  });
});
test.afterEach(() => expect(problems).toEqual([]));

const open = async (page: Page, query = '') => {
  await page.goto(`/demo/${query}`);
  await expect(page.locator('.dc-topbar')).toBeVisible();
};
const review = (page: Page) => page.getByRole('region', { name: 'Suggestions and comments' });
const pages = (page: Page) => page.getByRole('navigation', { name: 'Pages' });
const axe = async (page: Page) =>
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

test('the top bar is the one of every canvas', async ({ page }) => {
  for (const query of ['', '?long']) {
    await open(page, query);
    expect(await barProblems(page, { own: ['Data model'] })).toEqual([]);
  }
});

test('every view passes axe, in both themes', async ({ page }) => {
  test.slow();
  for (const colorScheme of ['light', 'dark'] as const) {
    await themed(page, colorScheme);
    for (const query of ['', '?empty', '?offline', '?working', '?draft']) {
      await open(page, query);
      await axe(page);
    }
    await page.getByRole('button', { name: 'View', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Explorations' }).click();
    await expect(page.getByRole('region', { name: 'Explorations' })).toBeVisible();
    await axe(page);
    await page.getByRole('button', { name: 'View', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Version history' }).click();
    await page.getByRole('button', { name: /^Before the meeting/ }).click();
    await expect(page.getByRole('region', { name: 'Earlier version' })).toBeVisible();
    await axe(page);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('region', { name: 'Earlier version' })).toHaveCount(0);
    await page.keyboard.press('Control+Alt+r');
    await expect(review(page)).toBeVisible();
    await axe(page);
    await page.getByRole('button', { name: 'Data model' }).click();
    await axe(page);
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog')).toBeVisible();
    await axe(page);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+/');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await axe(page);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 720, height: 800 });
    await page.getByRole('button', { name: /^Pages/ }).click();
    await axe(page);
    await page.setViewportSize({ width: 1280, height: 800 });
  }
});

test('pages are added, named, moved and deleted, by hand and by keys', async ({ page }) => {
  await open(page);
  const names = pages(page).locator('.db-page-open');
  await pages(page).getByRole('button', { name: 'New page' }).click();
  await page.getByRole('textbox', { name: 'Name of the page' }).fill('Plans');
  await page.keyboard.press('Enter');
  await expect(names).toHaveText(['Overview', 'Shops', 'Costs', 'Plans']);
  await expect(names.last()).toBeFocused();
  await expect(names.last()).toHaveAttribute('aria-current', 'page');

  await page.keyboard.press('Alt+ArrowUp');
  await expect(names).toHaveText(['Overview', 'Shops', 'Plans', 'Costs']);
  await page.keyboard.press('Control+z');
  await expect(names).toHaveText(['Overview', 'Shops', 'Costs', 'Plans']);
  await page.keyboard.press('ArrowUp');
  await expect(names.nth(2)).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('F2');
  await page.getByRole('textbox', { name: 'Name of the page' }).fill('Something else');
  await page.keyboard.press('Escape');
  await expect(names.nth(2)).toHaveText('Costs');
  await expect(names.nth(2)).toBeFocused();

  await names.nth(3).dragTo(names.first(), { targetPosition: { x: 10, y: 2 } });
  await expect(names).toHaveText(['Plans', 'Overview', 'Shops', 'Costs']);

  await names.first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete page' }).click();
  await expect(names).toHaveText(['Overview', 'Shops', 'Costs']);
});

test('a comment goes on what is selected, and Claude is asked from there', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Profit', exact: true }).click();
  await page.keyboard.press('Alt+a');
  const field = review(page).getByRole('textbox', { name: 'Ask AI about Profit' });
  await expect(field).toBeFocused();
  await field.fill('Why is it down?');
  await page.keyboard.press('Control+Enter');
  await expect(review(page).getByText('Waiting for the AI.')).toBeVisible();
  await page.evaluate(() => window.dashboard.set({ hears: false }));
  await expect(review(page).getByText(/The AI is not listening now/)).toBeVisible();
  const { anchor, comments } = await page.evaluate(() => window.dashboard.getState().threads[1]!);
  expect(anchor).toEqual({ widget: 'profit' });
  expect(comments[0]).toMatchObject({ body: 'Why is it down?', toClaude: true });
});

test('words that were not sent stay, whatever the panel does', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Alt+m');
  const field = review(page).getByRole('textbox', { name: 'Comment on Overview' });
  await field.fill('Not yet done');
  await page.getByRole('button', { name: 'Close suggestions and comments' }).click();
  await expect(review(page)).toBeHidden();
  await page.keyboard.press('Control+Alt+r');
  await expect(field).toHaveValue('Not yet done');
});

test('suggestions are gone through and settled with the shared keys', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('button', { name: /^Review 3/ })).toBeVisible();
  await page.keyboard.press('Control+Alt+.');
  await page.keyboard.press('Control+Alt+.');
  // The second one is about a widget on another page, which opens.
  await expect(pages(page).locator('[aria-current]')).toHaveText('Costs');
  await page.keyboard.press('Control+Alt+Enter');
  await expect(page.getByText('Accepted 1 suggestion.')).toBeVisible();
  await expect(page.getByRole('toolbar', { name: 'Review suggestions' })).toContainText(
    '1 suggestion',
  );
  await page.keyboard.press('Control+Alt+Backspace');
  await expect(page.getByRole('toolbar', { name: 'Review suggestions' })).toBeHidden();
});

test('a suggestion that is out of date can only be rejected', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const { suggestions } = window.dashboard.getState();
    window.dashboard.set({ suggestions: suggestions.map((one) => ({ ...one, stale: [0] })) });
  });
  await page.keyboard.press('Control+Alt+r');
  const [gone, part] = [0, 1].map((at) => review(page).locator('.dc-suggestion-card').nth(at));
  await expect(gone!.getByRole('button', { name: /^Accept/ })).toBeHidden();
  await expect(gone!.getByRole('button', { name: /^Reject/ })).toBeVisible();
  await expect(review(page).getByText(/so it can only be rejected/)).toHaveCount(1);
  // The other one has a change that still fits.
  await expect(part!.getByRole('button', { name: /^Accept/ })).toBeVisible();
  await expect(review(page).getByText('(changed since)')).toHaveCount(1);
  await axe(page);
  await page.keyboard.press('Control+Alt+.');
  await page.keyboard.press('Control+Alt+Enter');
  await expect(review(page).locator('.dc-suggestion-card')).toHaveCount(2);
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.getByText('Accepted 1 suggestion.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Accept', exact: true })).toBeDisabled();
});

test('the panel on the right shows one thing, and closing it brings back the last', async ({
  page,
}) => {
  await open(page);
  await page.getByRole('button', { name: 'Profit', exact: true }).click();
  const details = page.getByRole('region', { name: 'Profit' });
  await expect(details).toBeVisible();
  const { width } = (await details.boundingBox())!;
  await page.getByRole('button', { name: /^Review 3/ }).click();
  await expect(details).toBeHidden();
  expect((await review(page).boundingBox())!.width).toBe(width);
  await page.getByRole('button', { name: 'Close suggestions and comments' }).click();
  await expect(details).toBeVisible();
});

test('each thing has its own right-click menu', async ({ page }) => {
  await open(page);
  const items = async () => {
    const all = await page.getByRole('menuitem').allTextContents();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    return all.map((words) => words.replace(/(Ctrl|Alt|F2).*$/, ''));
  };
  await page.getByRole('button', { name: 'Profit', exact: true }).click({ button: 'right' });
  expect(await items()).toEqual(['Copy', 'Comment', 'Ask AI', 'Delete']);
  await page.locator('.demo-page').click({ button: 'right', position: { x: 600, y: 400 } });
  expect(await items()).toEqual(['Insert', 'Undo', 'Redo', 'Comment', 'Ask AI']);
  await page.locator('.dc-statusbar').click({ button: 'right' });
  expect(await items()).toEqual([
    'Undo',
    'Redo',
    'New page',
    'Comment',
    'Ask AI',
    'Command menu',
    'Keyboard shortcuts',
  ]);
  await page.keyboard.press('Control+Alt+r');
  await review(page).getByRole('article').first().click({ button: 'right' });
  expect(await items()).toEqual(['Show where', 'Accept', 'Reject']);
});

test('the command menu finds actions, and offers to ask Claude for the rest', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Control+k');
  await page.keyboard.type('html');
  await expect(page.getByRole('option').first()).toContainText('Export: HTML file');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('compare the two harbours');
  await page.getByRole('option', { name: /^Ask AI/ }).click();
  await expect(review(page).getByRole('textbox', { name: /^Ask AI about/ })).toHaveValue(
    'compare the two harbours',
  );
});

test('a press outside the command menu closes it', async ({ page }) => {
  await open(page);
  await page.keyboard.press('Control+k');
  const menu = page.getByRole('dialog', { name: 'Command menu' });
  await expect(menu).toBeVisible();
  await page.mouse.click(20, 700);
  await expect(menu).toHaveCount(0);
});

test('an export says what became of it', async ({ page }) => {
  await open(page);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: 'HTML file' }).click();
  expect((await download).suggestedFilename()).toBe('harbour-shops.html');
  await expect(page.getByRole('heading', { name: 'The HTML file is ready.' })).toBeVisible();
});

test('an empty dashboard says how to begin', async ({ page }) => {
  await open(page, '?empty');
  const steps = page.getByRole('region', { name: 'Where to begin' });
  await expect(steps.getByRole('button')).toHaveText(['Ask AI', 'Chart', 'Big number', 'Table']);
});

test('nothing is cut off in a narrow window, and one panel is open at a time', async ({ page }) => {
  for (const width of [1440, 1024, 720]) {
    await page.setViewportSize({ width, height: 800 });
    await open(page);
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over).toBe(0);
  }
  const left = page.getByRole('region', { name: 'Pages', exact: true });
  await page.getByRole('button', { name: /^Pages/ }).click();
  await expect(left).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(left).toBeHidden();
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Pages' }).click();
  await expect(left).toBeVisible();
  await page.keyboard.press('Control+Alt+r');
  await expect(review(page)).toBeVisible();
  await expect(left).toBeHidden();
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Version history' }).click();
  const versions = page.getByRole('region', { name: 'Version history' });
  await expect(versions).toBeVisible();
  await expect(review(page)).toBeHidden();
  await page.keyboard.press('Control+Alt+r');
  await expect(review(page)).toBeVisible();
  await expect(versions).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(review(page)).toBeHidden();
});
