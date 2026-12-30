// Charts on the real page, over the made-up shops: what is drawn, and what a click on a mark does.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { CHART_PAGES, CHART_WIDGETS } from '../alone/shops';
import { writeShops } from './harbour';
import { chart, heard, onMark } from './marks';
import { eachWithAnEngine, engine } from './started';
import { themed } from './themed';

eachWithAnEngine();

const PATH = 'reports/charts.dash';
const widget = (page: Page, id: string) => page.locator(`[data-widget="${id}"]`);
const big = (page: Page) => widget(page, 'chart-revenue').locator('.db-big');
const strip = (page: Page) => page.locator('.db-top');
let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
});
test.afterEach(() => expect(problems).toEqual([]));

async function open(page: Page, widgets: Record<string, Record<string, unknown>> = {}) {
  writeShops(engine.root, PATH, { pages: CHART_PAGES, widgets: { ...CHART_WIDGETS, ...widgets } });
  const { canvas } = await engine.call('open_dashboard', { path: PATH });
  await page.goto(canvas);
  await expect(big(page)).toHaveText('$10.28M');
}

test('every kind of chart is drawn, and the pages pass axe in both themes', async ({ page }) => {
  await open(page);
  for (const name of ['Charts', 'Every chart']) {
    await page.locator('.db-page-open', { hasText: name }).click();
    const own = Object.entries(CHART_WIDGETS).filter(
      ([, one]) => one.page === (name === 'Charts' ? 'charts' : 'kinds'),
    );
    for (const [id, { sentence }] of own) {
      const drawn = /big number|Filter|cross-tab|heat table/.test(sentence as string)
        ? '.db-shown'
        : '.dc-chart-svg > svg';
      await expect(widget(page, id).locator(drawn).first()).toBeVisible();
      await expect(widget(page, id)).not.toContainText('cannot show it yet');
    }
    for (const colorScheme of ['light', 'dark'] as const) {
      await themed(page, colorScheme);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    }
  }
});

test('a chart says every number to the arrow keys, and what is not over', async ({ page }) => {
  await open(page);
  const months = await heard(page, 'chart-months');
  expect(months).toHaveLength(30);
  expect(months[0]).toMatch(/^Jan 2024, Revenue \$/);
  await expect(widget(page, 'chart-months')).toContainText('Jun 2026 has data up to 17 Jun 2026.');
  const steps = await heard(page, 'chart-steps');
  expect(steps.at(-1)).toMatch(/^Total, /);
});

test('a click on a bar filters the page, the next one opens it, and Escape goes back', async ({
  page,
}) => {
  await open(page);
  await onMark(page, 'chart-target', 'Harbour');
  await expect(strip(page)).toContainText('Harbour');
  await expect(big(page)).toHaveText('$1.53M');
  // The others step back, and stay where they are.
  await expect(widget(page, 'chart-target').locator('.dc-chart-veil rect')).toHaveCount(11);
  await expect(widget(page, 'chart-heat').locator('tbody tr')).toHaveCount(1);
  // One more, with Ctrl.
  await onMark(page, 'chart-target', 'Orchard', { add: true });
  await expect(big(page)).not.toHaveText('$1.53M');
  await expect(widget(page, 'chart-target').locator('.dc-chart-veil rect')).toHaveCount(10);
  await page.keyboard.press('Escape');
  await expect(big(page)).toHaveText('$1.53M');
  await page.keyboard.press('Escape');
  await expect(big(page)).toHaveText('$10.28M');
  await expect(widget(page, 'chart-target').locator('.dc-chart-veil')).toHaveCount(0);

  await page.locator('.db-page-open', { hasText: 'Every chart' }).click();
  await onMark(page, 'kind-columns', 'North');
  await onMark(page, 'kind-columns', 'North');
  await expect(widget(page, 'kind-columns').getByRole('button', { name: /^Close/ })).toBeVisible();
  expect((await heard(page, 'kind-columns')).length).toBeGreaterThan(1);
  await widget(page, 'kind-columns')
    .getByRole('button', { name: /^Close/ })
    .click();
  await expect.poll(async () => (await heard(page, 'kind-columns')).length).toBe(4);
});

test('a chart is used with the keys alone', async ({ page }) => {
  await open(page);
  const bars = chart(page, 'chart-target');
  await bars.press('ArrowRight');
  await bars.press('ArrowRight');
  await expect(bars).toHaveAttribute('data-said', /^Harbour, /);
  await bars.press('Enter');
  await expect(big(page)).toHaveText('$1.53M');
  await expect(bars).toBeFocused();
});

test('a region keeps its color when a filter takes the others away', async ({ page }) => {
  await open(page);
  const colorOf = (name: string) =>
    widget(page, 'chart-regions')
      .locator('.dc-chart-legend li', { hasText: name })
      .locator('.dc-chart-swatch')
      .evaluate((one) => (one as HTMLElement).style.background);
  const before = await colorOf('South');
  await widget(page, 'chart-region').getByRole('button', { name: 'South', exact: true }).click();
  await expect(big(page)).not.toHaveText('$10.28M');
  // One series alone has no legend, so the color is read from its marks.
  const marks = widget(page, 'chart-regions').locator('.dc-chart-svg');
  await expect.poll(() => marks.innerHTML()).not.toContain('East');
  const rgb = before.match(/\d+/g)!.map(Number);
  const hex = `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
  expect((await marks.innerHTML()).toLowerCase()).toContain(hex);
});

test('a press beside the bars selects the chart, and a right-click is about its mark', async ({
  page,
}) => {
  await open(page);
  const box = (await chart(page, 'chart-target').boundingBox())!;
  await page.mouse.click(box.x + box.width - 6, box.y + box.height / 2 + 40);
  await expect(big(page)).toHaveText('$10.28M');
  await expect(widget(page, 'chart-target')).toBeFocused();
  await onMark(page, 'chart-target', 'Harbour', { button: 'right' });
  await page.getByRole('menuitem', { name: 'Show rows' }).click();
  const rows = page.locator('.db-side').getByRole('table').first();
  await expect(rows).toContainText('Harbour');
  await expect(rows).not.toContainText('Station');
});

test('Insert puts in a chart that is there at once', async ({ page }) => {
  await open(page);
  const before = await page.locator('[data-widget]').count();
  await page.getByRole('button', { name: 'Insert' }).click();
  await page.getByRole('menuitem', { name: 'Chart', exact: true }).click();
  await expect(page.locator('[data-widget]')).toHaveCount(before + 1);
  await expect(page.locator('[data-widget] .dc-chart-svg > svg')).toHaveCount(5);
});

test('a chart opens large, and a click there is picked on the page as well', async ({ page }) => {
  await open(page);
  await onMark(page, 'chart-target', 'Bridge', { button: 'right' });
  await page.getByRole('menuitem', { name: 'Open large' }).click();
  const large = page.locator('.db-large .dc-chart-picture');
  await expect(large).toBeVisible();
  expect((await large.boundingBox())!.width).toBeGreaterThan(700);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await large.press('Home');
  await large.press('Enter');
  await expect(page.locator('.db-large .dc-chart-veil rect')).toHaveCount(11);
  await page.locator('.db-large').getByRole('button', { name: 'Back' }).click();
  await expect(strip(page)).toContainText('Market Square');
});

test('the settings in a file are drawn', async ({ page }) => {
  await open(page, {
    'chart-kept': {
      ...{ page: 'charts', place: { x: 0, y: 64, w: 24, h: 16 } },
      ...{ type: 'data', sentence: 'Show Revenue by Region as columns' },
      'chart.labels.show': 'all',
      'chart.value.title': 'What was sold',
    },
  });
  // The settings of a file are those of the shared chart format.
  await expect(chart(page, 'chart-kept').locator('svg').first()).toContainText('What was sold');
});

test('no chart moves by itself, at whatever size', async ({ page }) => {
  test.setTimeout(90_000);
  const months = { ...CHART_WIDGETS['kind-pie']!, sentence: 'Show Revenue by Month as a pie' };
  await open(page, { 'kind-pie': months });
  await page.locator('.db-page-open', { hasText: 'Every chart' }).click();
  await expect(widget(page, 'kind-pie').locator('.dc-chart-svg > svg')).toBeVisible();
  // All at once, each at the same size, and then left alone.
  const moved = await page.evaluate(async () => {
    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
    const out = new Set<string>();
    const charts = [...document.querySelectorAll<HTMLElement>('.dc-chart')];
    for (let width = 160; width <= 720; width += 40)
      for (const height of [120, 180, 240, 330]) {
        for (const chart of charts)
          chart.style.cssText = `width: ${width}px; height: ${height}px; flex: none`;
        await wait(150);
        const watch = new MutationObserver((all) => {
          for (const { target } of all) {
            const id = (target as Element).closest?.<HTMLElement>('[data-widget]')?.dataset.widget;
            out.add(`${id} at ${width} by ${height}`);
          }
        });
        for (const chart of charts) watch.observe(chart, { childList: true, subtree: true });
        await wait(100);
        watch.disconnect();
      }
    return [...out];
  });
  expect(moved).toEqual([]);
});

test('dots, ranges and a Pareto say their numbers, and a share that is not true is left out', async ({
  page,
}) => {
  const margin = { ...CHART_WIDGETS['kind-steps']!, sentence: 'Show Margin by Shop as a Pareto' };
  await open(page, { 'kind-steps': margin });
  await page.locator('.db-page-open', { hasText: 'Every chart' }).click();
  const pareto = await heard(page, 'kind-pareto');
  expect(pareto[0]).toMatch(/^Market Square, Revenue \$[\d,]+, Running share 16%$/);
  expect(pareto.at(-1)).toMatch(/Running share 100%$/);
  expect((await heard(page, 'kind-ranges'))[0]).toMatch(/\$[\d,]+ to \$[\d,]+$/);
  expect((await heard(page, 'kind-dots'))[0]).toMatch(/^East, FY2024 .*, FY2027 /);

  // Margins add up to nothing, so no line says that they do.
  await expect(widget(page, 'kind-steps')).toContainText(
    'The bars do not add up to the total, so there is no line for the running share.',
  );
  expect((await heard(page, 'kind-steps'))[0]).not.toContain('Running share');

  // Each has its picture in the menu of charts.
  await widget(page, 'kind-dots').locator('h2').click();
  await page.getByRole('toolbar', { name: 'Selection' }).getByText('dots').click();
  await expect(page.getByRole('menuitem', { name: 'Steps', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  // A click on a dot, or on a bar that goes to the left, picks as any other.
  await onMark(page, 'kind-back', 'Harbour');
  await expect(strip(page)).toContainText('Harbour');
});

test('many names have a color each, and a small widget keeps what matters', async ({ page }) => {
  const at = (y: number, w: number, h: number) => ({ x: 0, y, w, h });
  await open(page, {
    'chart-many': {
      ...{ page: 'charts', type: 'data', place: at(64, 24, 16) },
      sentence: 'Show Revenue by Month and Shop as lines',
    },
    'chart-round': {
      ...{ page: 'charts', type: 'data', place: at(80, 24, 16) },
      sentence: 'Show Against target by Shop as a pie',
    },
    'chart-low': {
      ...{ page: 'charts', type: 'data', place: at(96, 8, 8) },
      sentence: 'Show Revenue by Month as lines',
    },
    'chart-number': {
      ...{ page: 'charts', type: 'data', place: at(104, 8, 6) },
      sentence: 'Show Revenue by Month as a big number',
    },
  });
  const many = widget(page, 'chart-many');
  const colors = await many
    .locator('.dc-chart-swatch')
    .evaluateAll((all) => all.map((one) => (one as HTMLElement).style.background));
  expect(colors).toHaveLength(12);
  expect(new Set(colors).size).toBe(12);
  // The names leave more than half of the room to the picture.
  const height = async (within: string) => (await many.locator(within).boundingBox())!.height;
  expect(await height('.dc-chart-plot')).toBeGreaterThan((await height('.db-chart')) / 2);

  const low = widget(page, 'chart-low');
  await expect(low.locator('.db-under')).toContainText('Jun 2026 has data up to');
  expect((await low.locator('.db-under').boundingBox())!.height).toBeLessThan(2);

  // A number for all months together is not by month, and it is never cut off.
  const number = widget(page, 'chart-number');
  await expect(number.locator('h2')).toHaveText('Revenue');
  const [box, letters] = [number.locator('.db-number'), number.locator('.db-big')];
  expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(
    (await letters.boundingBox())!.height,
  );

  // What is under a pie stands under it.
  const round = widget(page, 'chart-round');
  const [plot, under] = [round.locator('.dc-chart-plot'), round.locator('.db-under')];
  expect((await under.boundingBox())!.y).toBeGreaterThan((await plot.boundingBox())!.y);
});

test('nothing is promised at the lowest level, and a double-click there opens the chart large', async ({
  page,
}) => {
  await open(page);
  const bars = chart(page, 'chart-target');
  await onMark(page, 'chart-target', 'Harbour');
  const words = widget(page, 'chart-target').locator('.dc-chart-tip');
  await expect(words).toContainText('Harbour');
  await expect(words.locator('em')).toHaveCount(0);
  await onMark(page, 'chart-target', 'Orchard', { add: true });
  await expect(words.locator('em')).toHaveText('Pick only this');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(big(page)).toHaveText('$10.28M');
  const { x, y } = (await bars.locator('[data-entry="0"] [data-at="1"]').boundingBox())!;
  await page.mouse.dblclick(x + 20, y + 4);
  await expect(page.locator('.db-large .dc-chart-picture')).toBeVisible();
  await page.locator('.db-large').getByRole('button', { name: 'Back' }).click();

  // Where a bar has something in it, that opens and the chart stays where it is.
  await page.locator('.db-page-open', { hasText: 'Every chart' }).click();
  const north = chart(page, 'kind-columns').locator('[data-entry="0"] [data-at="1"]');
  await north.dblclick();
  await expect(widget(page, 'kind-columns').getByRole('button', { name: /^Close/ })).toBeVisible();
  await expect(page.locator('.db-large')).toHaveCount(0);
});

test('one small chart for each has one scale and one legend, and a bar is about both', async ({
  page,
}) => {
  const widgets = {
    'kind-steps': {
      ...CHART_WIDGETS['kind-steps']!,
      sentence: 'Show Profit by Quarter as a waterfall, one for each Region',
    },
    'kind-ranges': {
      ...CHART_WIDGETS['kind-ranges']!,
      sentence: 'Show Revenue by Year as a pie, one for each Region',
    },
  };
  await open(page, widgets);
  await page.locator('.db-page-open', { hasText: 'Every chart' }).click();
  const small = widget(page, 'kind-each').locator('.dc-charts-one');
  await expect(small.locator('h3')).toHaveText(['East', 'North', 'South', 'West']);
  // The scale stands once in a row.
  const says = (nth: number) => small.nth(nth).locator('svg text', { hasText: '$500K' });
  await expect(says(0)).toHaveCount(1);
  await expect(says(1)).toHaveCount(0);
  const lines = widget(page, 'kind-each-lines');
  await expect(lines.locator('.dc-chart-picture')).toHaveCount(12);
  await expect(lines.locator('.dc-chart-legend button')).toHaveText(['Revenue', 'Cost']);
  await lines.getByRole('button', { name: 'Cost' }).click();
  await expect(lines.locator('.dc-chart-back[data-entry="0"]')).toHaveCount(12);

  // Each waterfall ends at its own total, and all of them together at that of the page.
  const ends = (await heard(page, 'kind-steps')).filter((one) => one.startsWith('Total,'));
  expect(ends).toHaveLength(4);
  await expect(widget(page, 'kind-steps')).not.toContainText('do not add up');
  await expect(widget(page, 'kind-ranges').locator('.dc-chart-legend button')).toHaveCount(4);

  await onMark(page, 'kind-each', 'Q3 FY2025', { nth: 1 });
  await expect(strip(page)).toContainText('Q3 FY2025, North');
  expect(await heard(page, 'kind-pareto')).toHaveLength(3);
  await expect(small.nth(0).locator('.dc-chart-veil')).toHaveCount(1);
  // The second click opens the quarter, in that small chart as in the others.
  await onMark(page, 'kind-each', 'Q3 FY2025', { nth: 1 });
  await expect(widget(page, 'kind-each').locator('.db-path')).toContainText('Q3 FY2025');
  await page.keyboard.press('Escape');

  // The settings of the small charts are found by typing, and their field is in the sentence.
  await widget(page, 'kind-each').locator('h2').click();
  const bar = page.getByRole('toolbar', { name: 'Selection' });
  await page.keyboard.press('Control+k');
  await page.keyboard.type('small charts in a row');
  await page.getByRole('option', { name: /Small charts in a row/ }).click();
  await page
    .getByRole('spinbutton')
    .or(page.getByRole('textbox', { name: /Small charts/ }))
    .first()
    .fill('4');
  await page.keyboard.press('Enter');
  await expect
    .poll(
      async () =>
        new Set(await small.evaluateAll((all) => all.map((one) => one.getBoundingClientRect().top)))
          .size,
    )
    .toBe(1);
  await page.keyboard.press('Escape');
  await bar.getByText('Region').click();
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  await expect(widget(page, 'kind-each').locator('.dc-chart-picture')).toHaveCount(1);
});

test('stacks stand beside each other in groups, and a bar is about its group too', async ({
  page,
}) => {
  await open(page);
  await page.locator('.db-page-open', { hasText: 'Every chart' }).click();
  const groups = widget(page, 'kind-groups');
  const [marks, names] = [groups.locator('[data-entry="0"] [data-at]'), groups.locator('svg text')];
  // Each shop stands in its own region only.
  await expect(marks).toHaveCount(12);
  await expect(names.filter({ hasText: /^(East|North|South|West)$/ })).toHaveCount(4);
  await expect(groups).toContainText('Wider, this chart names each bar.');
  expect((await heard(page, 'kind-groups'))[0]).toContain('East, Canal Street');

  await onMark(page, 'kind-groups', 'North, Lighthouse');
  await expect(strip(page)).toContainText('North, Lighthouse');
  await expect(groups.locator('.dc-chart-veil')).toHaveCount(1);
  await page.keyboard.press('Escape');

  await groups.locator('h2').click();
  await page
    .getByRole('button', { name: /Open large/ })
    .first()
    .click();
  const large = page.locator('.db-large');
  await expect(large.locator('svg text', { hasText: 'Lighthouse' })).toHaveCount(1);
  await expect(large).not.toContainText('Wider, this chart');
});

test('a histogram filters by the range of a bar, and its ranges can be wider', async ({ page }) => {
  await open(page);
  await page.locator('.db-page-open', { hasText: 'Every chart' }).click();
  const histogram = widget(page, 'kind-histogram');
  const says = histogram.locator('svg text');
  await expect(says.filter({ hasText: /^\$0$/ })).toHaveCount(1);
  await expect(says.filter({ hasText: /^\$[\d,]+\+$/ })).toHaveCount(1);
  const bars = await heard(page, 'kind-histogram');
  expect(bars[1]).toMatch(/^\$200 to \$400, Days [\d,]+/);
  expect(bars.at(-1)).toMatch(/ and up, Days/);

  await onMark(page, 'kind-histogram', '$200 to $400');
  await expect(strip(page)).toContainText('200 to 400');
  await expect(histogram.locator('.dc-chart-veil')).toHaveCount(1);
  // The others are about these rows only.
  await expect(widget(page, 'kind-histogram-each').locator('[data-entry="0"]')).toHaveCount(4);
  await page.keyboard.press('Escape');
  await expect(strip(page)).not.toContainText('200 to 400');

  await histogram.locator('h2').click();
  await page.getByRole('button', { name: 'Change Revenue' }).click();
  await page.getByRole('menuitem', { name: 'Ranges' }).hover();
  await page.getByRole('menuitemcheckbox', { name: '500', exact: true }).click();
  await expect(page.locator('.db-sentence')).toContainText('Revenue (in ranges of 500 to 3000)');
  expect((await heard(page, 'kind-histogram'))[0]).toMatch(/^\$0 to \$500, Days/);
});

test('a number that a chart goes by comes in ranges, and can be shown as it is', async ({
  page,
}) => {
  await open(page);
  await page.locator('.db-page-open', { hasText: 'Every chart' }).click();
  await widget(page, 'kind-columns').locator('h2').click();
  const sentence = page.locator('.db-sentence');
  const pick = async (part: RegExp, field: string) => {
    await page.getByRole('toolbar').getByRole('button', { name: part }).click();
    await page.getByRole('menu').getByText(field, { exact: true }).click();
  };
  await pick(/^Change Region/, 'Orders');
  await expect(sentence).toContainText('by Orders (in ranges) as columns');
  await expect(widget(page, 'kind-columns')).not.toContainText('not in this chart');
  await pick(/^Change Orders/, 'Ranges');
  await page.getByText('Each number', { exact: true }).click();
  await expect(sentence).toContainText('by Orders as columns');
  await pick(/^Change Orders/, 'Shop');
  await expect(sentence).toContainText('by Shop as columns');
});
