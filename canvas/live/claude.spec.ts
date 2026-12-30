// Claude's side as a person sees it: a page that Claude builds, taking its work back, and a question to it.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { binary, eachWithAnEngine, engine, repo, settings } from './started';

eachWithAnEngine();

const PATH = 'reports/harbour-shops.dash';
const file = (id: string) => join(engine.root, PATH, `widgets/${id}.json`);
const read = (id: string) => JSON.parse(readFileSync(file(id), 'utf8'));
const files = () => readdirSync(join(engine.root, PATH, 'widgets')).length;
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);
const review = (page: Page) => page.getByRole('region', { name: 'Suggestions and comments' });

async function open(page: Page) {
  cpSync(join(repo, 'examples/harbour-shops.dash'), join(engine.root, PATH), { recursive: true });
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(widget(page, 'revenue')).toBeVisible();
}

const buildCosts = () =>
  engine.call('add_widgets', {
    path: PATH,
    newPage: { title: 'Costs' },
    widgets: [
      { words: 'Costs are under plan.' },
      { sentence: 'Show Costs by Month as a line', title: 'Costs by month' },
    ],
  });

test('a page that Claude builds shows at once, and one press takes it back', async ({ page }) => {
  await open(page);
  const before = files();
  await buildCosts();
  const pages = page.getByRole('navigation', { name: 'Pages' });
  await pages.getByRole('button', { name: 'Costs', exact: true }).click();
  await expect(page.getByText('Costs are under plan.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Costs by month' })).toBeVisible();
  expect(files()).toBe(before + 2);

  await page.keyboard.press('Alt+z');
  await expect(pages.getByRole('button', { name: 'Costs', exact: true })).toHaveCount(0);
  await expect.poll(files).toBe(before);
  await expect(widget(page, 'revenue')).toBeVisible();
});

test('words that the person changes on Claude’s page stay when Claude changes them too', async ({
  page,
}) => {
  await open(page);
  await buildCosts();
  const pages = page.getByRole('navigation', { name: 'Pages' });
  await pages.getByRole('button', { name: 'Costs', exact: true }).click();
  const words = page.locator('[data-widget]', { hasText: 'Costs are under plan.' });
  const id = (await words.getAttribute('data-widget'))!;
  await words.dblclick();
  await page.keyboard.type(' For now.');
  await page.keyboard.press('Escape');
  const mine = 'Costs are under plan. For now.';
  await expect.poll(() => read(id).words).toBe(mine);

  const change = {
    path: PATH,
    reason: 'It is shorter.',
    widgets: [{ id, words: 'Costs are fine.' }],
  };
  await expect(engine.call('change_widgets', change)).rejects.toThrow('For now.');
  expect(read(id).words).toBe(mine);
  // The page is the person's too now, so what Claude wants next is a suggestion.
  await engine.call('change_widgets', change);
  await page.getByRole('button', { name: 'Review 3: 2 suggestions' }).click();
  await expect(review(page)).toContainText('It is shorter.');
  expect(read(id).words).toBe(mine);
});

test('a question on a widget wakes Claude, and its answer shows there', async ({ page }) => {
  await open(page);
  // As in a session that stays open, whatever this test itself runs in.
  const session = { CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_PID: '', CI: '', GITHUB_ACTIONS: '' };
  const listens = spawn(binary, ['hook', 'listen'], {
    cwd: engine.root,
    env: { ...settings(), ...session, DASHBOARD_CANVAS_ROOT: engine.root },
  });
  let said = '';
  listens.stderr.setEncoding('utf8').on('data', (text) => (said += text));
  listens.stdin.end(JSON.stringify({ session_id: 'live', hook_event_name: 'Stop' }));
  const ended = once(listens, 'close');
  try {
    await widget(page, 'revenue-by-month').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Ask AI' }).click();
    await page
      .getByRole('textbox', { name: 'Ask AI about Against target', exact: true })
      .fill('Does this have returns in it?');
    await page.keyboard.press('Control+Enter');
    expect((await ended)[0]).toBe(2);
  } finally {
    listens.kill();
  }
  // It says where the question is, and leaves what it says to the tool.
  expect(said).toContain('harbour-shops.dash');
  expect(said).not.toContain('Does this have');

  const { requests } = await engine.call('get_feedback', { path: PATH });
  const asked = requests.find((request: { askedHere?: boolean }) => request.askedHere);
  await engine.call('reply', { path: PATH, thread: asked.thread, body: 'No, they are left out.' });
  await expect(review(page)).toContainText('No, they are left out.');
});

test('@ai in a comment asks it, and it signs its answer as AI', async ({ page }) => {
  await open(page);
  await widget(page, 'revenue-by-month').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Comment/ }).click();
  await page.getByRole('textbox', { name: /^Comment on/ }).fill('@ai which month is best?');
  await page.keyboard.press('Control+Enter');
  await expect(review(page)).toContainText('@ai which month is best?');

  const find = async () => {
    const { requests } = await engine.call('get_feedback', { path: PATH });
    return requests.find((one: object) => JSON.stringify(one).includes('which month is best'));
  };
  let asked: { thread: string } | undefined;
  await expect.poll(async () => (asked ??= await find())).toBeTruthy();
  await engine.call('reply', { path: PATH, thread: asked!.thread, body: 'June.' });
  const card = review(page).locator(`[data-thread="${asked!.thread}"]`);
  await expect(card).toContainText('June.');
  await expect(card.locator('.dc-comment-author', { hasText: /^AI$/ })).toBeVisible();
});

test('a draft fills the open page with numbers from the files, and the next one changes them', async ({
  page,
}) => {
  const at = 'shops.dash';
  writeFileSync(join(engine.root, 'sales.csv'), 'Shop,Revenue\nHarbor,120\nStation,80\n');
  const { canvas } = await engine.call('new_dashboard', { path: at });
  await page.goto(canvas);
  await expect(page.getByRole('navigation', { name: 'Pages' })).toBeVisible();
  const draft = (formula: string) =>
    engine.call('draft_dashboard', {
      path: at,
      title: 'Shops',
      headline: 'We sold {sold}.',
      model: ['table Sales from sales.csv', `sold = ${formula} "Sold"`],
      questions: [
        { asks: 'How much did we sell?', metrics: ['sold'] },
        { asks: 'Where?', metrics: ['sold'], by: ['Sales[Shop]'], as: 'table' },
      ],
    });
  await draft('SUM(Sales[Revenue])');
  await expect(widget(page, 'sold')).toContainText('200');
  await expect(page.getByText('We sold 200.')).toBeVisible();
  await expect(widget(page, 'sold-by-shop')).toContainText('Station');
  await draft('SUM(Sales[Revenue]) * 10');
  await expect(widget(page, 'sold')).toContainText('2,000');
  // The next export of the same file. What the reader picked stays picked.
  await widget(page, 'sold-by-shop').getByRole('button', { name: 'Harbor', exact: true }).click();
  await expect(widget(page, 'sold')).toContainText('1,200');
  writeFileSync(join(engine.root, 'sales.csv'), 'Shop,Revenue\nHarbor,150\nStation,80\nPier,50\n');
  await expect(widget(page, 'sold-by-shop')).toContainText('Pier');
  await expect(widget(page, 'sold')).toContainText('1,500');
  await page.locator('.db-top').getByRole('button').first().click();
  await expect(widget(page, 'sold')).toContainText('2,800');
});
