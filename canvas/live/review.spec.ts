// What waits for the person: suggestions and comments where they belong on the page, and a way back from each answer.
import { cpSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { eachWithAnEngine, engine, repo } from './started';
import { themed } from './themed';

eachWithAnEngine();

const PATH = 'reports/harbour-shops.dash';
const names = (folder: string) => {
  const at = join(engine.root, PATH, folder);
  return existsSync(at) ? readdirSync(at).sort() : [];
};
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);
const cards = (page: Page) => page.locator('.dc-suggestion-card');
const review = (page: Page) => page.getByRole('region', { name: 'Suggestions and comments' });
const suggest = (tool: string, more: object) =>
  engine.call(tool, { path: PATH, mode: 'suggest', reason: 'It is clearer.', ...more });

async function open(page: Page) {
  cpSync(join(repo, 'examples/harbour-shops.dash'), join(engine.root, PATH), { recursive: true });
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  // Claude has read it, so that it may change it.
  await engine.call('read_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(widget(page, 'revenue')).toBeVisible();
}

test('accepting and rejecting are steps of undo, and bring the suggestion back', async ({
  page,
}) => {
  await open(page);
  await suggest('change_widgets', { remove: ['holiday-note'] });
  const [widgets, waiting] = [names('widgets'), names('suggestions')];
  await page.keyboard.press('Control+Alt+r');
  const accept = review(page).getByRole('button', { name: 'Accept: Remove the widget' });
  await expect(accept).toBeVisible();

  await accept.click();
  await expect(widget(page, 'holiday-note')).toHaveCount(0);
  await expect.poll(() => names('widgets')).toHaveLength(widgets.length - 1);
  await page.keyboard.press('Control+z');
  await expect(widget(page, 'holiday-note')).toBeVisible();
  await expect(accept).toBeVisible();
  await expect.poll(() => names('widgets')).toEqual(widgets);
  await expect.poll(() => names('suggestions')).toEqual(waiting);

  await review(page).getByRole('button', { name: 'Reject: Remove the widget' }).click();
  await expect(accept).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(accept).toBeVisible();
  await expect.poll(() => names('suggestions')).toEqual(waiting);
});

test('the page shows what is suggested, and a press on it opens the card', async ({ page }) => {
  await open(page);
  await suggest('add_widgets', {
    page: 'overview',
    widgets: [{ sentence: 'Show Rent as a big number', title: 'Rent' }],
  });
  await suggest('change_widgets', { widgets: [{ id: 'headline', words: 'Revenue is behind.' }] });
  const outline = page.locator('.db-outline');
  await expect(outline).toHaveCount(1);
  await expect(outline).toContainText('Rent');
  await widget(page, 'headline')
    .getByRole('button', { name: /^Suggestion from/ })
    .click();
  await expect(review(page)).toBeVisible();
  const card = cards(page).filter({ hasText: 'Revenue is behind.' });
  await expect(card).toBeInViewport();
  // The words stand where they will be, before and after.
  await expect(widget(page, 'headline').locator('ins')).toContainText('Revenue is behind.');
  for (const colorScheme of ['light', 'dark'] as const) {
    await themed(page, colorScheme);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  }
});

test('only the page that is open is there, however often another one opens', async ({ page }) => {
  await open(page);
  const pages = page.getByRole('navigation', { name: 'Pages' });
  for (const name of ['Shop by shop', 'Overview', 'Shop by shop', 'Overview'])
    await pages.getByRole('button', { name, exact: true }).click();
  await expect(widget(page, 'revenue')).toHaveCount(1);
  await expect(page.locator('.db-board')).toHaveCount(1);
});

test('all that Claude did for one request goes back in one press', async ({ page }) => {
  await open(page);
  const before = names('widgets');
  const made = await engine.call('add_widgets', {
    path: PATH,
    batch: 'costs',
    newPage: { title: 'Costs' },
    widgets: [{ id: 'costs-note', words: 'Costs are under plan.' }],
  });
  await engine.call('change_pages', {
    path: PATH,
    batch: 'costs',
    pages: [{ id: made.page, title: 'What we spend' }],
  });
  const pages = page.getByRole('navigation', { name: 'Pages' });
  await expect(pages.getByRole('button', { name: /^What we spend/ })).toBeVisible();
  await page.keyboard.press('Alt+z');
  await expect(pages.locator('.db-page-open')).toHaveText(['Overview', 'Shop by shop']);
  await expect.poll(() => names('widgets')).toEqual(before);
});

test('after a comment is sent, the keys are on it', async ({ page }) => {
  await open(page);
  await widget(page, 'revenue-by-month').click();
  await page.keyboard.press('Alt+m');
  await page.keyboard.type('Is this with returns?');
  await page.keyboard.press('Control+Enter');
  const mine = review(page).getByRole('article').filter({ hasText: 'Is this with returns?' });
  await expect(mine).toBeFocused();
  await expect(
    widget(page, 'revenue-by-month').getByRole('button', { name: /comment/ }),
  ).toBeVisible();
  const [file] = names('comments').slice(-1);
  expect(readFileSync(join(engine.root, PATH, 'comments', file!), 'utf8')).toBeTruthy();
});
