import { expect, test } from '@playwright/test';

/** The pass mark: a filter on a million rows, in milliseconds. */
const MARK = 100;
const FILTERS = [
  'by month, another shop',
  'by month, another region',
  'by shop, another item',
  'by shop, over another amount',
  'by shop, from another day',
];

for (const slower of [1, 4]) {
  test(`a million rows, on a processor ${slower === 1 ? 'as it is' : 'four times slower'}`, async ({
    page,
  }) => {
    if (slower > 1) {
      const devtools = await page.context().newCDPSession(page);
      await devtools.send('Emulation.setCPUThrottlingRate', { rate: slower });
    }
    await page.goto('/');
    await page.getByText('Ready').waitFor();
    const taken = await page.evaluate(() => window.held.measure());
    console.warn(`${'milliseconds'.padEnd(34)}   first  middle    most`);
    for (const [name, { first, middle, most }] of Object.entries(taken)) {
      const row = [first, middle, most].map((ms) => ms.toFixed(1).padStart(8)).join('');
      console.warn(`${name.padEnd(34)}${row}`);
    }
    if (slower === 1) for (const name of FILTERS) expect(taken[name]!.middle).toBeLessThan(MARK);
  });
}
