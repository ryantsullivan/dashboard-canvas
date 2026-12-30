import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { frames, middle, place, pull, widget } from './hands';

const said: string[] = [];
test.beforeEach(async ({ page }) => {
  said.length = 0;
  page.on('console', (m) => said.push(m.text()));
  page.on('pageerror', (e) => said.push(e.message));
  await page.goto('/');
  await expect(widget(page, 'sales')).toBeVisible();
});
// Nothing shows in the console in normal use.
test.afterEach(() => expect(said).toEqual([]));

const selected = (page: Page) =>
  page
    .locator('[data-widget][data-selected]')
    .evaluateAll((all) => all.map((el) => (el as HTMLElement).dataset.widget));
const drag = async (page: Page, id: string, dx: number, dy: number) => {
  const from = await middle(page, id);
  await pull(page, from, { x: from.x + dx, y: from.y + dy });
};

test('a drag shows where it lands, the others make room, and one undo takes it back', async ({
  page,
}) => {
  await drag(page, 'sales', 0, 130);
  await expect(page.locator('.db-landing')).toHaveCount(1);
  await expect(page.locator('.db-guide').first()).toBeAttached();
  await page.mouse.up();
  await expect(page.locator('.db-landing')).toHaveCount(0);
  expect(await place(page, 'sales')).toBe('0,7 12x7');
  expect(await place(page, 'months')).toBe('0,14 32x20');
  expect(await place(page, 'orders')).toBe('12,0 12x7');
  await page.keyboard.press('Control+z');
  expect(await place(page, 'sales')).toBe('0,0 12x7');
  expect(await place(page, 'months')).toBe('0,7 32x20');
  await page.keyboard.press('Control+Shift+z');
  expect(await place(page, 'sales')).toBe('0,7 12x7');
});

test('dropped on the middle of one like it, the two change places', async ({ page }) => {
  await pull(page, await middle(page, 'sales'), await middle(page, 'returns'));
  await page.mouse.up();
  expect(await place(page, 'sales')).toBe('36,0 12x7');
  expect(await place(page, 'returns')).toBe('0,0 12x7');
});

test('Control puts one anywhere, over the others', async ({ page }) => {
  const from = await middle(page, 'sales');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.keyboard.down('Control');
  await page.mouse.move(from.x + 207, from.y + 141, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Control');
  expect(await place(page, 'sales')).toMatch(/^\d+\.\d+,\d+\.\d+ 12x7 free$/);
  expect(await place(page, 'months')).toBe('0,7 32x20');
  // The next drag leaves it free, and the menu puts it back.
  await drag(page, 'sales', 13, 0);
  await page.mouse.up();
  expect(await place(page, 'sales')).toContain('free');
  await widget(page, 'sales').click({ button: 'right' });
  await page.getByRole('menuitemcheckbox', { name: 'Place freely' }).click();
  await expect.poll(() => place(page, 'sales')).toMatch(/^\d+,\d+ 12x7$/);
});

test('Escape gives up a drag, and everything goes back', async ({ page }) => {
  const before = await widget(page, 'months').boundingBox();
  await drag(page, 'sales', 100, 200);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await place(page, 'sales')).toBe('0,0 12x7');
  await expect.poll(() => widget(page, 'months').boundingBox()).toEqual(before);
  await expect(widget(page, 'sales')).not.toHaveAttribute('data-held');
});

test('a corner resizes, and the neighbour gives up space', async ({ page }) => {
  await widget(page, 'months').click();
  const handle = (await page.locator('[data-sides="e"]').boundingBox())!;
  const at = { x: handle.x + 5, y: handle.y + 100 };
  await pull(page, at, { x: at.x + 105, y: at.y });
  await page.mouse.up();
  expect(await place(page, 'months')).toBe('0,7 36x20');
  expect(await place(page, 'regions')).toBe('36,7 12x20');
  await page.keyboard.press('Control+z');
  expect(await place(page, 'regions')).toBe('32,7 16x20');
});

test('several are chosen with Shift or a box, line up and are grouped', async ({ page }) => {
  await widget(page, 'sales').click();
  await widget(page, 'orders').click({ modifiers: ['Shift'] });
  expect(await selected(page)).toEqual(['sales', 'orders']);
  const bar = page.getByRole('toolbar', { name: 'Selection' });
  await bar.getByRole('button', { name: 'Align left' }).click();
  expect(await place(page, 'orders')).toBe('0,7 12x7');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+g');
  await page.keyboard.press('Escape');
  expect(await selected(page)).toEqual([]);

  // One of a group brings the other along. The next press reaches it alone, and then those beside it.
  await widget(page, 'sales').click();
  expect(await selected(page)).toEqual(['sales', 'orders']);
  await widget(page, 'sales').click();
  expect(await selected(page)).toEqual(['sales']);
  await widget(page, 'orders').click();
  expect(await selected(page)).toEqual(['orders']);
  await page.keyboard.press('Escape');
  expect(await selected(page)).toEqual(['sales', 'orders']);
  await page.keyboard.press('Control+Shift+g');
  await page.keyboard.press('Escape');

  // A box from the space between two rows.
  const box = (await widget(page, 'returns').boundingBox())!;
  await pull(
    page,
    { x: box.x + box.width + 3, y: box.y + box.height + 5 },
    { x: box.x - 40, y: box.y + 20 },
  );
  await page.mouse.up();
  expect(await selected(page)).toEqual(['basket', 'returns']);
});

test('what is locked is not dragged, and nothing moves it', async ({ page }) => {
  await widget(page, 'months').click();
  await page.keyboard.press('Control+Shift+l');
  await expect(page.locator('[data-sides]')).toHaveCount(0);
  await drag(page, 'months', 100, 100);
  await page.mouse.up();
  expect(await place(page, 'months')).toBe('0,7 32x20');
  await drag(page, 'sales', 0, 130);
  await page.mouse.up();
  expect(await place(page, 'months')).toBe('0,7 32x20');
});

test('everything can be done with the keys', async ({ page }) => {
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(widget(page, 'sales')).toBeFocused();
  expect(await selected(page)).toEqual(['sales']);
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
  expect(await place(page, 'sales')).toBe('0,5 12x7');
  await expect(page.locator('.db [role="status"]')).toHaveText('Sales: column 1, row 6');
  // Five presses are one move.
  await page.keyboard.press('Control+z');
  expect(await place(page, 'sales')).toBe('0,0 12x7');
  await page.keyboard.press('Control+ArrowDown');
  expect(await place(page, 'sales')).toBe('0,0 12x8');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Alt+Shift+ArrowRight');
  expect(await place(page, 'sales')).toBe('12,0 12x7');
  expect(await place(page, 'orders')).toBe('0,0 12x7');
  // It keeps the keys, though it is now the second one on the page.
  await expect(widget(page, 'sales')).toBeFocused();
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  expect(await selected(page)).toEqual(['sales', 'basket', 'returns']);
  await page.keyboard.press('Alt+F10');
  await expect(page.getByRole('button', { name: 'Align left' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Align center' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(widget(page, 'returns')).toBeFocused();
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  expect(await selected(page)).toEqual([]);
});

test('a copy and a deleted one are one step each, and Tidy is in the menu of the page', async ({
  page,
}) => {
  await widget(page, 'sales').click();
  await page.keyboard.press('Control+d');
  await expect(page.locator('[data-widget]')).toHaveCount(13);
  expect(await place(page, 'months')).toBe('0,14 32x20');
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-widget]')).toHaveCount(12);
  await widget(page, 'months').click();
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-widget]')).toHaveCount(11);
  const gap = (await page.locator('.db-board').boundingBox())!;
  await page.mouse.click(gap.x + 200, gap.y + 250, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Tidy' }).click();
  await expect.poll(() => place(page, 'regions')).toBe('0,7 16x20');
});

test('the first click selects, and a click in what is selected is about a part of it', async ({
  page,
}) => {
  const bar = widget(page, 'regions').locator('rect').nth(24);
  await bar.click();
  expect(await page.evaluate(() => window.parts)).toEqual([]);
  await bar.click();
  expect(await page.evaluate(() => window.parts)).toEqual(['regions rect']);
  // A drag that begins there is no click, neither for the board nor for the bar.
  await drag(page, 'regions', 0, 60);
  await page.mouse.up();
  expect(await page.evaluate(() => window.parts)).toEqual(['regions rect']);
});

test('moving one draws no chart again', async ({ page }) => {
  const before = await page.evaluate(() => ({ ...window.drawn }));
  await drag(page, 'sales', 0, 130);
  await page.mouse.up();
  await frames(page);
  expect(await page.evaluate(() => window.drawn)).toEqual(before);
});

test('what someone else changes during a drag shows, and the drag goes on', async ({ page }) => {
  await drag(page, 'sales', 0, 130);
  await page.evaluate(() =>
    window.edits.receive(
      window.edits
        .widgets()
        .filter((w) => w.id !== 'best')
        .map((w) => (w.id === 'stock' ? { ...w, place: { ...w.place, h: 20 } } : w)),
    ),
  );
  await expect(page.locator('[data-widget]')).toHaveCount(11);
  await page.mouse.up();
  expect(await place(page, 'sales')).toBe('0,7 12x7');
  expect(await place(page, 'stock')).toBe('0,56 16x20');
});

test('near the edge of the view a drag scrolls it', async ({ page }) => {
  const from = await middle(page, 'sales');
  await pull(page, from, { x: from.x, y: 790 });
  await expect
    .poll(() => page.locator('.db-view').evaluate((el) => el.scrollTop))
    .toBeGreaterThan(300);
  await page.mouse.up();
});

test('a narrow window lays the page out anew and keeps the places', async ({ page }) => {
  const before = await place(page, 'returns');
  await page.setViewportSize({ width: 600, height: 800 });
  await expect(page.locator('.db-board')).toHaveAttribute('data-narrow');
  const [a, b] = [
    (await widget(page, 'sales').boundingBox())!,
    (await widget(page, 'orders').boundingBox())!,
  ];
  expect(a.y).toBe(b.y);
  expect(a.width).toBeGreaterThan(250);
  expect(await place(page, 'returns')).toBe(before);
  // There, a drag only changes places.
  await pull(page, await middle(page, 'sales'), await middle(page, 'orders'));
  await page.mouse.up();
  expect(await place(page, 'sales')).toBe('12,0 12x7');
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(wide).toBeLessThanOrEqual(600);
});

test('closing the menu of the empty page selects nothing', async ({ page }) => {
  await widget(page, 'months').click();
  // Between the first two rows.
  const box = (await widget(page, 'months').boundingBox())!;
  const empty = { x: box.x + 200, y: box.y - 6 };
  const close = async () => {
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(await selected(page)).toEqual([]);
  };
  // Straight away, and after a press there.
  await page.mouse.click(empty.x, empty.y, { button: 'right' });
  await close();
  await widget(page, 'months').click();
  await page.mouse.click(empty.x, empty.y);
  await page.mouse.click(empty.x, empty.y, { button: 'right' });
  await close();
  // The menu of a widget gives the keys back to that.
  await widget(page, 'months').click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(widget(page, 'months')).toBeFocused();
  expect(await selected(page)).toEqual(['months']);
});

test('the toolbar keeps off the words of the widgets around it', async ({ page }) => {
  // Between a table above and headings below, in the middle of the view.
  await widget(page, 'stock').scrollIntoViewIfNeeded();
  for (const [a, b] of [
    ['hours', 'weather'],
    ['stock', 'staff'],
    ['months', 'regions'],
  ] as const) {
    await widget(page, a).click();
    await widget(page, b).click({ modifiers: ['Shift'] });
    const bar = page.getByRole('toolbar', { name: 'Selection' });
    await expect(bar).toBeVisible();
    await page.waitForTimeout(300);
    const covered = await bar.evaluate((el) => {
      const it = el.getBoundingClientRect();
      const words: string[] = [];
      for (const w of document.querySelectorAll('[data-widget]:not([data-selected])')) {
        const inside = w.getBoundingClientRect();
        const texts = document.createTreeWalker(w, NodeFilter.SHOW_TEXT);
        while (texts.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(texts.currentNode);
          const r = range.getBoundingClientRect();
          const low = Math.min(r.bottom, inside.bottom);
          if (r.left < it.right && it.left < r.right && r.top < it.bottom && it.top < low)
            words.push(range.toString());
        }
      }
      return words;
    });
    expect(covered, `${a} and ${b}`).toEqual([]);
    await page.keyboard.press('Escape');
  }
});

test('Select all and Lock have a picture in the menus', async ({ page }) => {
  const box = (await widget(page, 'months').boundingBox())!;
  await page.mouse.click(box.x + 200, box.y - 6, { button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Select all' }).locator('svg')).toBeVisible();
  await page.keyboard.press('Escape');
  await widget(page, 'months').click({ button: 'right' });
  const lock = page.getByRole('menuitem', { name: 'Lock' });
  await expect(lock.locator('svg')).toBeVisible();
  await lock.click();
  await expect(page.locator('[data-sides]')).toHaveCount(0);
  await widget(page, 'months').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Unlock' }).locator('svg')).toBeVisible();
});

test('nothing for the accessibility check to find, in both themes', async ({ page }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    // A menu that is still fading in has too little contrast.
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const check = async () =>
      expect(
        (
          await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
    await check();
    await widget(page, 'sales').click();
    await widget(page, 'orders').click({ modifiers: ['Shift'] });
    await check();
    await widget(page, 'orders').click({ button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await check();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
});
