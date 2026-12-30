import type { Page } from '@playwright/test';

export const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);

type Kept = { id: string; place: { x: number; y: number; w: number; h: number; free?: boolean } };
declare global {
  interface Window {
    edits: { widgets: () => Kept[]; receive: (w: Kept[]) => void };
    drawn: Record<string, number>;
    parts: string[];
  }
}

/** "0,0 12x7" for a widget, as it is kept. */
export const place = (page: Page, id: string) =>
  page.evaluate((id) => {
    const p = window.edits.widgets().find((w) => w.id === id)?.place;
    return p && `${p.x},${p.y} ${p.w}x${p.h}${p.free ? ' free' : ''}`;
  }, id);

export async function middle(page: Page, id: string) {
  const box = (await widget(page, id).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Presses at a point, and goes to another in steps, without letting go. */
export async function pull(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await frames(page);
}

export const frames = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
