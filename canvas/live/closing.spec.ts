// Whatever opens over the page closes again: with a press anywhere outside it, and with Escape.
import { expect, test, type Page } from '@playwright/test';
import { CHART_PAGES, CHART_WIDGETS } from '../alone/shops';
import { writeShops } from './harbour';
import { chart } from './marks';
import { eachWithAnEngine, engine } from './started';

eachWithAnEngine();

const PATH = 'reports/charts.dash';
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);
const topbar = (page: Page, name: string) =>
  page.locator('.dc-topbar').getByRole('button', { name, exact: true });
const select = async (page: Page) => {
  if (!(await page.getByRole('toolbar').isVisible()))
    await widget(page, 'chart-regions').getByRole('heading').click();
};
const tool = async (page: Page, name: string) => {
  await select(page);
  await page.getByRole('toolbar').getByRole('button', { name, exact: true }).click();
};

const OPENS: Record<string, (page: Page) => Promise<void>> = {
  'the Insert menu': (page) => topbar(page, 'Insert').click(),
  'the AI menu': (page) => page.locator('.dc-topbar').getByRole('button', { name: /^AI/ }).click(),
  'the View menu': (page) => topbar(page, 'View').click(),
  'the search': (page) => page.keyboard.press('Control+k'),
  'the shortcuts': (page) => page.keyboard.press('Control+/'),
  'the HTML file': async (page) => {
    await topbar(page, 'Export').click();
    await page.getByRole('menuitem', { name: 'HTML file' }).click();
  },
  'the dates': (page) => widget(page, 'chart-dates').getByRole('button').first().click(),
  'the menu of a page': (page) =>
    page.getByRole('button', { name: 'Actions for Charts', exact: true }).click(),
  'the menu of a widget': (page) =>
    widget(page, 'chart-regions').getByRole('heading').click({ button: 'right' }),
  'a part of the sentence': (page) => tool(page, 'Change Month'),
  'the settings of a chart': (page) => tool(page, 'Chart settings'),
  'the settings of an axis': async (page) => {
    await select(page);
    await chart(page, 'chart-regions').click({ position: { x: 15, y: 60 } });
  },
};

/** The same, in the data model. */
const IN_MODEL: typeof OPENS = {
  'a new metric': (page) => page.getByRole('button', { name: 'New metric', exact: true }).click(),
  'a new input': (page) => page.getByRole('button', { name: 'New input or scenario' }).click(),
  'a new hierarchy': (page) => page.getByRole('button', { name: 'New hierarchy' }).click(),
  'the menu of a hierarchy': (page) =>
    page
      .getByRole('region', { name: 'Hierarchies' })
      .locator('li .dm-item')
      .first()
      .click({ button: 'right' }),
  'a new field': (page) => page.getByRole('button', { name: 'New field', exact: true }).click(),
  'the files': (page) => page.getByRole('button', { name: 'Add a file' }).click(),
  'the menu of a table': (page) =>
    page.locator('.dm-table-name').first().click({ button: 'right' }),
  'the menu of a field': (page) =>
    page.locator('.dm-table [data-field]').first().click({ button: 'right' }),
  'the menu of a link': (page) => page.locator('.dm-joint').first().click({ button: 'right' }),
  'what a field is linked to': async (page) => {
    await page.locator('.dm-table [data-field]').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Link to another table…' }).click();
  },
};

test('a press outside closes every menu and dialog, and so does Escape', async ({ page }) => {
  test.slow();
  writeShops(engine.root, PATH, { pages: CHART_PAGES, widgets: CHART_WIDGETS });
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(chart(page, 'chart-regions')).toBeVisible();
  const over = page.locator('[role="menu"]:visible, [role="dialog"]:visible');
  const all = [...Object.entries(OPENS), ...Object.entries(IN_MODEL)];
  for (const [name, opens] of all) {
    if (opens === Object.values(IN_MODEL)[0]) await topbar(page, 'Data model').click();
    for (const how of ['a press', 'Escape']) {
      await test.step(`${name}, with ${how}`, async () => {
        await opens(page);
        await expect(over.first()).toBeVisible();
        const { width, height } = page.viewportSize()!;
        // What opened hears of a press outside only a moment after it shows. Nobody is that quick, but a test is.
        await page.waitForTimeout(100);
        // An empty part of the bar at the bottom. The menu of a widget is so tall that it covers the middle.
        if (how === 'Escape') await page.keyboard.press('Escape');
        else await page.mouse.click(width * 0.75, height - 12);
        await expect(over).toHaveCount(0);
      });
    }
  }
});
