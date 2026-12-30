// What the AI sees of its work, and how it uses the page as a reader does.
import { createHash } from 'node:crypto';
import { cpSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { eachWithAnEngine, engine, repo } from './started';

eachWithAnEngine();

const PATH = 'shops.dash';
const WIDE = 1180;

interface Seen {
  page: { id: string; title: string };
  steps?: { changed?: { widget: string; before: string; now: string }[]; problem?: string }[];
  problems: { widget?: string; says: string }[];
  notDrawn?: { widget: string }[];
  widgets: { id: string }[];
  pictures: string[];
  withSuggestions?: string;
  /** The width and height of each picture. */
  sizes: [number, number][];
}

/** The page that is drafted from a real request, and a second one. */
test.beforeEach(async () => {
  const from = join(repo, 'evals/shops-against-target');
  cpSync(join(from, 'files'), engine.root, { recursive: true });
  const asked = JSON.parse(readFileSync(join(from, 'asked.json'), 'utf8'));
  const questions = asked.questions.map(({ question, ...rest }: { question: object }) => ({
    ...rest,
    ...question,
  }));
  // A second big number, which only this test needs.
  const where = ['Calendar[Year] = 2026'];
  questions.push({ asks: 'How many orders is that?', metrics: ['orders'], where });
  await engine.call('draft_dashboard', { ...asked, questions, path: PATH });
});

const table = (id: string, sentence: string, [x, y, w, h]: number[]) => ({
  id,
  type: 'data',
  title: id,
  sentence,
  place: { x, y, w, h },
});
const more = (...widgets: object[]) =>
  engine.call('add_widgets', { path: PATH, newPage: { title: 'More' }, widgets });

async function look(args: object = {}): Promise<Seen> {
  const { content, structuredContent, isError } = await engine.ask('tools/call', {
    name: 'look_at_page',
    arguments: { path: PATH, ...args },
  });
  if (isError) throw new Error(content[0].text);
  const pictures = content.filter(({ type }: { type: string }) => type === 'image');
  const sizes = pictures.map(({ data }: { data: string }) => {
    const png = Buffer.from(data, 'base64');
    return [png.readUInt32BE(16), png.readUInt32BE(20)];
  });
  expect(sizes).toHaveLength(structuredContent.pictures.length);
  return { ...structuredContent, sizes };
}
const saysOf = ({ problems }: Seen, id: string) =>
  problems.filter(({ widget }) => widget === id).map(({ says }) => says);
const saved = () => {
  const all = readdirSync(engine.root, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(json|model)$/.test(name) && !name.startsWith('.state'))
    .sort();
  const hash = createHash('sha256');
  for (const name of all) hash.update(name).update(readFileSync(join(engine.root, name)));
  return hash.digest('hex');
};

test('a draft is seen as a reader has it, and nothing is wrong with it', async () => {
  const seen = await look();
  expect(seen.page.title).toBe('Overview');
  expect(seen.problems).toEqual([]);
  expect(seen.widgets.map(({ id }) => id)).toContain('revenue');
  expect(seen.sizes[0]![0]).toBe(WIDE);
  expect(seen.pictures).toEqual(['The whole page, as large as a reader has it.']);
});

test('what is cut off, empty, or out of reach is told', async () => {
  const long = 'This goes on for many lines, far more than there is room for. '.repeat(6);
  await more(
    { id: 'long', type: 'words', words: long, place: { x: 0, y: 0, w: 8, h: 4 } },
    { id: 'roomy', type: 'words', words: 'Short.', place: { x: 8, y: 0, w: 16, h: 20 } },
    table('narrow', 'Show Revenue, Orders and Average order by Shop as table', [0, 20, 8, 16]),
    table('low', 'Show Revenue by Shop as table', [8, 20, 16, 6]),
    table('nearly', 'Show Revenue by Shop as table', [24, 20, 16, 11]),
    table('wrong', 'Show Bananas as a number', [24, 0, 16, 10]),
    { id: 'far', type: 'words', words: 'Far below.', place: { x: 0, y: 120, w: 8, h: 4 } },
  );
  const seen = await look({ steps: [{ page: 'More' }] });
  expect(saysOf(seen, 'long')[0]).toMatch(
    /cannot be read in full\. It needs a height of about \d+/,
  );
  expect(saysOf(seen, 'roomy')).toEqual([
    'More than half of it is empty. A height of about 3 is enough.',
  ]);
  expect(saysOf(seen, 'narrow').join(' ')).toContain('columns are out of sight');
  expect(saysOf(seen, 'low').join(' ')).toMatch(/of its 4 rows|None of its rows/);
  expect(saysOf(seen, 'nearly').join(' ')).toMatch(
    /1 of its 4 rows is out of sight until somebody scrolls\. A height of about 1\d shows them all/,
  );
  expect(saysOf(seen, 'wrong')).toEqual(['There is no metric called “Bananas”.']);
  expect(seen.problems).toContainEqual({ says: 'Nothing is on the page from y 36 to 120.' });
  // A long page comes in parts, none of them made smaller.
  expect(seen.sizes.length).toBeGreaterThan(1);
  for (const [width, height] of seen.sizes) {
    expect(width).toBe(WIDE);
    expect(height).toBeLessThanOrEqual(1400);
  }
});

test('the AI picks in filters and rows, goes to another page, and nothing is saved', async () => {
  await more(
    table('shops', 'Show Revenue by Shop as table', [0, 0, 24, 16]),
    table('lines', 'Show Revenue by Line as table', [24, 0, 24, 16]),
    {
      id: 'find',
      type: 'filter',
      sentence: 'Filter by Line as a search box',
      place: { x: 0, y: 16, w: 12, h: 4 },
    },
  );
  const before = saved();
  const seen = await look({
    steps: [
      { widget: 'filter-shop', click: 'Shop' },
      { click: 'Harbor' },
      { click: 'Station', add: true },
      { key: 'Escape' },
      { page: 'More' },
      { widget: 'shops', click: 'Harbor' },
      { widget: 'find', type: 'kay' },
    ],
    everyStep: true,
  });
  const changed = (step: number) => seen.steps![step]!.changed ?? [];
  expect(seen.steps!.some(({ problem }) => problem)).toBe(false);
  expect(changed(1)).toContainEqual(
    expect.objectContaining({ widget: 'orders', before: 'Orders 4,300', now: 'Orders 1,191' }),
  );
  expect(changed(1).find(({ widget }) => widget === 'revenue')!.now).toContain('Down 0.8%');
  expect(changed(2)).toContainEqual(
    expect.objectContaining({ widget: 'filter-shop', now: 'Shop Harbor, Station' }),
  );
  expect(changed(5).map(({ widget }) => widget)).toEqual(['lines']);
  expect(changed(6).find(({ widget }) => widget === 'lines')!.now).not.toContain('Paddles');
  expect(seen.page.title).toBe('More');
  expect(seen.pictures[0]).toBe('After step 1. The window, with what is open in it.');
  expect(seen.pictures).toHaveLength(7);
  expect(saved()).toBe(before);
});

test('a step that cannot be done says what is there', async () => {
  const { steps } = await look({
    steps: [{ widget: 'filter-shop', click: 'Shop' }, { click: 'Bananas' }, { click: 'Harbor' }],
  });
  expect(steps).toHaveLength(2);
  expect(steps![1]!.problem).toBe(
    'Nothing called “Bananas” can be pressed in what is open. There is “All”, “Harbor”, “Lakeside”, “Old Mill”, “Station”.',
  );
  await expect(look({ widget: 'nobody' })).rejects.toThrow('There is no widget `nobody`');
  await expect(look({ page: 'nowhere' })).rejects.toThrow('There is no page `nowhere`');
});

test('one widget comes twice as large, and suggestions are seen as accepted', async () => {
  const { sizes, pictures } = await look({ widget: 'revenue', dark: true });
  expect(pictures[0]).toContain('twice as large');
  expect(sizes[0]![0]).toBeGreaterThan(700);

  await engine.call('add_widgets', {
    path: PATH,
    batch: 'words',
    page: 'overview',
    mode: 'suggest',
    reason: 'It says what to do next.',
    widgets: [{ id: 'next', type: 'words', words: 'What to do next' }],
  });
  const seen = await look();
  expect(seen.widgets.map(({ id }) => id)).toContain('next');
  expect(seen.withSuggestions).toBeTruthy();
});

test('the AI reads the numbers of a chart, and clicks on its marks', async () => {
  await more(
    table('shops', 'Show Revenue (largest first) by Shop as bars', [0, 0, 24, 20]),
    table('share', 'Show Revenue by Region as a pie', [24, 0, 24, 20]),
    table('months', 'Show Revenue by Month as lines', [0, 20, 48, 16]),
  );
  const seen = await look({
    steps: [
      { page: 'More' },
      { widget: 'shops', click: 'Old Mill' },
      { widget: 'shops', key: 'Escape' },
      { widget: 'share', click: 'North' },
    ],
  });
  expect(seen.notDrawn).toBeUndefined();
  expect(seen.problems).toEqual([]);
  const [, shop, back, region] = seen.steps!;
  for (const step of [shop, back, region]) expect(step!.problem).toBeUndefined();
  expect(shop!.changed!.map(({ widget }) => widget)).toContain('months');
  expect(shop!.changed!.find(({ widget }) => widget === 'months')!.now).toMatch(/[$€£]?\d/);
  expect(region!.changed!.map(({ widget }) => widget)).toContain('shops');
  // A name that is not there is answered with those that are.
  const wrong = await look({ steps: [{ page: 'More' }, { widget: 'shops', click: 'Nowhere' }] });
  expect(wrong.steps![1]!.problem).toContain('Old Mill');
});
