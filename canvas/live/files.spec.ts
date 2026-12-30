import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { eachWithAnEngine, engine, repo } from './started';

eachWithAnEngine();

const PATH = 'harbour-shops.dash';
const example = join(repo, 'examples', PATH);

test('pages, comments and suggestions reach the files', async ({ page }) => {
  const { root } = engine;
  cpSync(example, join(root, PATH), { recursive: true });
  const json = (file: string) => JSON.parse(readFileSync(join(root, PATH, file), 'utf8'));
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  const names = page.getByRole('navigation', { name: 'Pages' }).locator('.db-page-open');
  await expect(names).toHaveText(['Overview', 'Shop by shop']);

  await page.getByRole('button', { name: 'New page' }).click();
  await page.getByRole('textbox', { name: 'Name of the page' }).fill('Costs');
  await page.keyboard.press('Enter');
  const pages = () =>
    readdirSync(join(root, PATH, 'pages'))
      .filter((f) => f.endsWith('.json'))
      .map((f) => json(`pages/${f}`).title);
  await expect.poll(() => pages().sort()).toEqual(['Costs', 'Overview', 'Shop by shop']);

  await page.keyboard.press('Alt+m');
  await page.getByRole('textbox', { name: 'Comment on Costs' }).fill('Add the rent');
  await page.keyboard.press('Control+Enter');
  const said = () =>
    readdirSync(join(root, PATH, 'comments'))
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.stringify(json(`comments/${f}`)));
  await expect.poll(() => said().filter((one) => one.includes('Add the rent')).length).toBe(1);

  const { changes } = json('suggestions/clearer-title.json');
  const file = join(root, PATH, `${changes[0].part}.json`);
  const before = readFileSync(file, 'utf8');
  const { title } = JSON.parse(before);
  writeFileSync(file, before.replace(title, 'Changed by hand'));
  const stale = page.getByText(/so it can only be rejected/);
  await expect(stale).toBeVisible();
  writeFileSync(file, before);
  await expect(stale).toBeHidden();
  await page.keyboard.press('Control+Alt+.');
  await page.keyboard.press('Control+Alt+Enter');
  await expect(page.getByText('Accepted 1 suggestion.')).toBeVisible();
  await expect.poll(() => json(`${changes[0].part}.json`).title).toBe(changes[0].after);
  await expect
    .poll(() => existsSync(join(root, PATH, 'suggestions/clearer-title.json')))
    .toBe(false);
});
