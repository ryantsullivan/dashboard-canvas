// A page can be scrolled to the end of its last widget, also with the finger or the pointer on a table that scrolls itself.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { WIDGETS } from '../alone/shops';
import { writeShops } from './harbour';
import { eachWithAnEngine, engine } from './started';

eachWithAnEngine();

const PATH = 'reports/shops.dash';
const PHONE = { width: 412, height: 802 };

async function open(page: Page) {
  const months = { ...WIDGETS.months, place: { x: 0, y: 40, w: 48, h: 12 } };
  writeShops(engine.root, PATH, { widgets: { months } });
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(page.locator('[data-widget="months"] tbody tr').first()).toBeVisible();
}

/** What scrolls the page, how much of it is left, and where its last table ends, which has more rows than it shows. */
const state = (page: Page) =>
  page.evaluate(() => {
    const table = document.querySelector('[data-widget="months"] .db-rows')!;
    const view = table.closest('.db-view, .db-file-view')!;
    const widget = table.closest('[data-widget]')!.getBoundingClientRect();
    const box = view.getBoundingClientRect();
    const button = document.querySelector('.dc-panel-toggle')?.getBoundingClientRect();
    return {
      left: Math.round(view.scrollHeight - view.clientHeight - view.scrollTop),
      rows: table.scrollHeight - table.clientHeight,
      top: Math.max(widget.top, box.top),
      x: widget.left + 160,
      ends: widget.bottom,
      room: Math.min(box.bottom, button?.width ? button.top : Infinity),
    };
  });

/** Only ever moves with what is under the last widget. */
async function toTheEnd(page: Page, move: (x: number, y: number) => Promise<void>) {
  await page.evaluate(() => {
    const widget = document.querySelector('[data-widget="months"]')!;
    const view = widget.closest('.db-view, .db-file-view')!;
    view.scrollTop +=
      widget.getBoundingClientRect().top - view.getBoundingClientRect().bottom + 130;
  });
  const first = await state(page);
  expect(first.left).toBeGreaterThan(0);
  expect(first.rows).toBeGreaterThan(0);
  await expect(async () => {
    const { x, top } = await state(page);
    await move(x, top + 100);
    expect((await state(page)).left).toBe(0);
  }).toPass({ timeout: 20_000, intervals: [200] });
  const { ends, room } = await state(page);
  expect(ends).toBeLessThanOrEqual(room);
}

async function swipe(page: Page) {
  const touch = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at: { x: number; y: number }[]) =>
    touch.send('Input.dispatchTouchEvent', { type, touchPoints: at });
  return async (x: number, y: number) => {
    await send('touchStart', [{ x, y }]);
    for (let by = 20; by <= 160; by += 20) await send('touchMove', [{ x, y: y - by }]);
    await send('touchEnd', []);
    await page.waitForTimeout(150);
  };
}
const wheel = (page: Page) => async (x: number, y: number) => {
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, 150);
  await page.waitForTimeout(150);
};

test('a finger on the last table gets to the end of the page, and of a saved file', async ({
  page,
  browser,
}) => {
  await open(page);
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: 'HTML file' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'The HTML file is ready.' })).toBeVisible();

  const context = await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true });
  for (const from of [
    page.url(),
    pathToFileURL(join(engine.root, 'build/reports/shops.html')).href,
  ]) {
    const phone = await context.newPage();
    await phone.goto(from);
    await expect(phone.locator('[data-widget="months"] tbody tr').first()).toBeVisible();
    await toTheEnd(phone, await swipe(phone));
  }
  await context.close();
});

test('the wheel over the last table gets to the end of the page in a low window', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await open(page);
  await toTheEnd(page, wheel(page));
});
