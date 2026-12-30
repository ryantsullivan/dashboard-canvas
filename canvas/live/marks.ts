// The marks of a chart, for a test that uses one as a person does: by looking for it with the pointer.
import { expect, type Locator, type Page } from '@playwright/test';

export const chart = (page: Page, id: string) =>
  page.locator(`[data-widget="${id}"] .dc-chart-picture`);

/** Clicks on the mark of a category, once the words beside the pointer name it and say what a click does. */
export async function onMark(
  page: Page,
  id: string,
  label: string,
  {
    button = 'left',
    add = false,
    nth = 0,
  }: { button?: 'left' | 'right'; add?: boolean; /** Which small chart. */ nth?: number } = {},
): Promise<void> {
  const picture = chart(page, id).nth(nth);
  await picture.scrollIntoViewIfNeeded();
  // Its place is read from the page, so what is on the way has to be there first.
  await page.waitForTimeout(250);
  const at = await picture.evaluate(async (one: HTMLElement, label) => {
    const isIt = () => one.dataset.said?.startsWith(`${label},`);
    const turn = () => new Promise((done) => setTimeout(done, 15));
    const middle = (el: Element) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    };
    // A line is one mark for all, and the arrow keys put a dot on it. A bar is a mark of its own.
    one.focus();
    for (let i = 0; i < 60 && !isIt(); i++) {
      one.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await turn();
    }
    const dot = isIt() && one.querySelector('.dc-chart-over circle');
    const marks = dot ? [dot] : [...one.querySelectorAll('[data-entry] *, .dc-chart-svg rect')];
    const places = marks.map(middle);
    one.blur();
    for (const at of places) {
      const on = document.elementFromPoint(at.x, at.y);
      if (!on || !one.contains(on)) continue;
      const { x: clientX, y: clientY } = at;
      const move = { bubbles: true, clientX, clientY, pointerType: 'mouse' };
      on.dispatchEvent(new PointerEvent('pointermove', move));
      await turn();
      if (isIt() && one.dataset.pick !== undefined) return at;
    }
    return null;
  }, label);
  expect(at, `a mark for ${label} in ${id}`).not.toBeNull();
  await page.mouse.move(at!.x, at!.y);
  if (add) await page.keyboard.down('Control');
  await page.mouse.click(at!.x, at!.y, { button });
  if (add) await page.keyboard.up('Control');
}

/** All that a chart says, as somebody hears it who goes through it with the arrow keys. Small charts follow each other. */
export async function heard(page: Page, id: string): Promise<string[]> {
  await expect(chart(page, id).first()).toBeVisible();
  const all: string[] = [];
  for (const picture of await chart(page, id).all()) all.push(...(await heardIn(picture)));
  return all;
}
async function heardIn(picture: Locator): Promise<string[]> {
  await picture.press('Home');
  const all: string[] = [];
  for (;;) {
    const said = (await picture.getAttribute('data-said'))!;
    if (said === all.at(-1)) break;
    all.push(said);
    await picture.press('ArrowRight');
  }
  // Escape would also take back what is picked.
  await picture.blur();
  return all;
}
