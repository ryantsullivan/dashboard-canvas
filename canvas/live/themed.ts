import type { Page } from '@playwright/test';

/**
 * Shows the page in a theme, without motion. Colors still change over one frame then, and a check of the contrast
 * that comes before it sees the text of one theme on the background of the other.
 */
export async function themed(page: Page, colorScheme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
  await page.evaluate(async () => {
    const frame = () => new Promise((next) => requestAnimationFrame(next));
    await frame();
    await frame();
  });
}
