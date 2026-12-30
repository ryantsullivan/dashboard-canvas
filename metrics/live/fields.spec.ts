import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const list = (page: Page) => page.getByRole('navigation', { name: 'Metrics and fields' });
const panel = (page: Page) => page.locator('.dm-metric');
const line = (page: Page) => page.getByRole('textbox', { name: 'The field as a line' });
const name = (page: Page) => page.getByRole('textbox', { name: 'Name of the field' });
const finder = (page: Page, title: string) =>
  page.locator('.dm-panel').getByRole('button', { name: title, exact: true });

/** One more field of a table of the list, which begins as another one. */
async function newField(page: Page, table: string, from: string) {
  await page.goto('/');
  const item = list(page)
    .getByRole('region', { name: 'Fields' })
    .getByRole('button', { name: table, exact: true });
  if ((await item.getAttribute('aria-expanded')) === 'false') await item.click();
  await item.locator('..').getByRole('button', { name: 'New field' }).click();
  await finder(page, from).click();
  await expect(name(page)).toBeVisible();
}
const add = async (page: Page, title: string) => {
  await panel(page).getByRole('button', { name: 'Add', exact: true }).click();
  await page.locator('.dc-menu:not(.dm-panel)').getByText(title, { exact: true }).click();
};

test('an amount in groups, with names that follow their limits until somebody gives one', async ({
  page,
}) => {
  await newField(page, 'Orders', 'Price');
  await expect(line(page)).toHaveValue('Orders[Price 2] = Orders[Price]');
  // It was just made, so typing gives it a name.
  await expect(name(page)).toBeFocused();
  await page.keyboard.type('Size');
  await page.keyboard.press('Enter');
  await expect(line(page)).toHaveValue('Orders[Size] = Orders[Price]');

  await add(page, 'In groups');
  const groups = page.getByRole('group', { name: 'Groups' });
  await expect(groups.getByRole('textbox').first()).toHaveValue(/^Up to \d+$/);
  await groups.getByRole('button', { name: /^Where it ends/ }).click();
  await page.getByRole('textbox', { name: 'Where it ends' }).fill('20');
  await page.keyboard.press('Enter');
  await expect(line(page)).toHaveValue(
    'Orders[Size] = IF(Orders[Price] <= 20, "Up to 20", "Over 20")',
  );
  await groups.getByRole('button', { name: 'Group', exact: true }).click();
  await groups.getByRole('textbox').first().fill('Small');
  await page.keyboard.press('Enter');
  await expect(line(page)).toHaveValue(
    /<= 20, "Small", IF\(.*<= 60, "Over 20 to 60", "Over 60"\)\)/,
  );
  const holds = panel(page).getByRole('listitem');
  await expect(holds).toHaveCount(3);
  await expect(holds.first()).toHaveText(/^Small[\d,]+$/);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  // It is a field like any other, with the kind that it holds.
  await expect(list(page).getByRole('button', { name: /^text Size/ })).toBeVisible();
});

test('a field of others, its name everywhere, and what uses it keeps it', async ({ page }) => {
  await newField(page, 'Orders', 'Price');
  await add(page, 'Times…');
  await finder(page, 'Units').click();
  await expect(line(page)).toHaveValue('Orders[Price 2] = Orders[Price] * Orders[Units]');
  await list(page)
    .getByRole('button', { name: /^number Price 2/ })
    .click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'New metric' }).click();
  await expect(page.getByRole('textbox', { name: 'The metric as a line' })).toHaveValue(
    /SUM\(Orders\[Price 2\]\)/,
  );
  await list(page)
    .getByRole('button', { name: /^number Price 2/ })
    .click();
  await expect(panel(page).getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await name(page).fill('Paid');
  await name(page).press('Enter');
  await expect(line(page)).toHaveValue('Orders[Paid] = Orders[Price] * Orders[Units]');
  await panel(page).getByRole('button', { name: 'Price 2' }).click();
  await expect(page.getByRole('textbox', { name: 'The metric as a line' })).toHaveValue(
    /SUM\(Orders\[Paid\]\)/,
  );
});

test('a condition can end in a word, and a wrong line says why and is not saved', async ({
  page,
}) => {
  await newField(page, 'Orders', 'Customer');
  await line(page).fill('Orders[Customer 2] = IF(Orders[Returned], "Back", "Kept")');
  await line(page).press('Enter');
  await expect(panel(page).getByRole('listitem')).toHaveCount(2);
  const other = panel(page).getByRole('button', { name: /^Otherwise: Kept/ });
  await other.click();
  await page.getByRole('textbox', { name: 'Otherwise' }).fill('Stayed');
  await page.keyboard.press('Enter');
  await expect(line(page)).toHaveValue(/"Back", "Stayed"\)$/);
  await line(page).fill('Orders[Customer 2] = Orders[Nothing] * 2');
  await expect(page.getByRole('alert')).toContainText('Nothing');
  await line(page).press('Escape');
  await expect(line(page)).toHaveValue(/"Back", "Stayed"\)$/);
  await panel(page).getByRole('button', { name: 'Delete' }).click();
  await expect(list(page).getByRole('button', { name: /Customer 2/ })).toHaveCount(0);
});

test('two dates give days, and a clock time gives minutes and its hour', async ({ page }) => {
  await newField(page, 'Trips', 'Back');
  await add(page, 'Days since…');
  await finder(page, 'Out').click();
  await expect(line(page)).toHaveValue('Trips[Back 2] = Trips[Back] - Trips[Out]');
  await expect(panel(page).getByText('From 1 to 10')).toBeVisible();

  await newField(page, 'Trips', 'Leaves');
  await add(page, 'Minutes until…');
  await finder(page, 'Arrives').click();
  await expect(line(page)).toHaveValue(
    'Trips[Leaves 2] = SECONDS(Trips[Leaves], Trips[Arrives]) / 60',
  );
  await expect(panel(page).getByText('From 50 to 150')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Remove this step' }).first().click();
  await panel(page).getByRole('button', { name: 'Remove this step' }).first().click();
  await add(page, 'Hour');
  await expect(line(page)).toHaveValue('Trips[Leaves 2] = HOUR(Trips[Leaves])');
  await expect(panel(page).getByText('From 6 to 17')).toBeVisible();
});
