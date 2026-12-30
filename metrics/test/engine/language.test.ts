// Every word of the language goes into the menus and comes back out, checked with the real metrics engine.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createMetrics } from '@canvas/design/metrics';
import {
  comparing,
  conditionOf,
  formulaOf,
  isCondition,
  isLiteral,
  partsOf,
  same,
  stepsOf,
  togetherOf,
  type Expr,
  type Step,
} from '../../src/formula.ts';
import { MODEL, tables } from '../../demo/data.ts';

const here = (path: string) => new URL(path, import.meta.url);
const wasm = await WebAssembly.compile(readFileSync(here('../../../widgets/demo/metrics.wasm')));

/** The formula as the menus take it apart, at every depth, and put together again. */
function through(x: Expr): Expr {
  const { base, steps } = stepsOf(x);
  return formulaOf({ base: throughBase(base), steps: steps.map(throughStep) });
}

function throughBase(x: Expr): Expr {
  if ('aggregate' in x) {
    const { of, where, ...rest } = x.aggregate;
    return {
      aggregate: { ...rest, of: through(of), ...(where && { where: through(where) }) },
    };
  }
  if ('call' in x) {
    assert.equal(x.call[0], 'if', 'only IF is left to begin with');
    return { call: ['if', x.call[1].map(through)] };
  }
  if (isCondition(x)) {
    const group = togetherOf(x);
    if (group) return conditionOf({ ...group, items: group.items.map(through) })!;
    const parts = partsOf(x);
    return comparing({
      ...parts,
      left: through(parts.left),
      right: parts.right.map(through),
    });
  }
  assert.ok(isLiteral(x) || 'field' in x || 'name' in x, `no menu for ${JSON.stringify(x)}`);
  return x;
}

function throughStep(step: Step): Step {
  if (step.do === 'sum') return { ...step, by: through(step.by) };
  if (step.do === 'where') return { ...step, is: through(step.is) };
  if (step.do === 'round' && step.places) return { ...step, places: through(step.places) };
  if (step.do === 'ifblank') return { ...step, other: through(step.other) };
  return step;
}

const WORDS = `
SUM(Orders[Price] * Orders[Units])
SUM(-Orders[Price] * (Orders[Units] - 1) / 2)
AVERAGE(Orders[Amount]) - MEDIAN(Orders[Amount]) + STDEV(Orders[Amount])
MAX(Orders[Day]) - MIN(Orders[Day])
PERCENTILE(Orders[Amount], 0.9)
COUNT(Orders)
COUNT(Orders[Customer] WHERE Orders[Amount] > 500 AND NOT Orders[Returned])
COUNTUNIQUE(Orders[Customer])
LAST(Stock[Units] BY Stock[Shop]) / FIRST(Stock[Units])
ROUND(ABS(revenue - target), 2)
ROUND(revenue)
IF(revenue > target, revenue, 0)
IF(revenue IS BLANK OR target = 0, -1, IFBLANK(revenue, 0))
IFBLANK(revenue AT LAST YEAR, 0)
revenue WHERE Shops[Region] = "North"
revenue WHERE Shops[Region] <> "North"
revenue WHERE Shops[Region] IN ("North", "East")
revenue WHERE NOT Shops[Region] IN ("North", "East")
revenue WHERE Calendar[Month] BETWEEN 2026-01 AND 2026-06
revenue WHERE Calendar[Date] >= 2026-01-15
revenue WHERE Shops[Shop] CONTAINS "Ha" OR Shops[Shop] STARTS WITH "S"
revenue WHERE NOT (Shops[Region] = "North" OR Shops[Region] = "East")
revenue WHERE NOT (Shops[Region] = "North" AND Calendar[Year] = 2026)
revenue WHERE (Shops[Region] = "North" OR Shops[Region] = "East") AND Calendar[Year] = 2026
revenue WHERE Shops[Region] = "North" AND (Shops[Region] = "East" AND Calendar[Year] = 2026)
revenue WHERE Calendar[Season] = "Holiday"
revenue WHERE Shops[Region] IS BLANK
revenue WHERE NOT Shops[Region] IS BLANK
COUNT(Orders WHERE Orders[Amount] > Orders[Price] * 2)
revenue AT LAST YEAR
revenue AT 3 MONTHS AGO
revenue AT PREVIOUS PERIOD
revenue / (revenue AT LAST YEAR) - 1
(revenue - (revenue AT LAST YEAR)) / (revenue AT LAST YEAR)
revenue - (revenue AT PREVIOUS PERIOD)
revenue OVER LAST 28 DAYS
revenue OVER YEAR TO DATE
revenue OVER ALL TO DATE
target UP TO Sales
COUNT(Orders) OPEN UNTIL Orders[Day]
COUNT(Orders) REACHING Shops[Region]
revenue OF ALL Shops
revenue OF ALL Shops[Region]
revenue OF ALL (Shops[Region], Shops[Shop])
revenue OF TOTAL
revenue SHARE OF ALL Shops
revenue SHARE OF TOTAL
((revenue OVER LAST 28 DAYS) AT LAST YEAR) WHERE Shops[Region] = "North"
-(revenue - target) * 2
revenue / (target / (revenue + 1))
AVERAGE(revenue BY Shops[Shop])
MEDIAN(revenue / orders BY Shops[Region], Calendar[Month])
PERCENTILE(SUM(Orders[Amount]), 0.9 BY Orders[Customer])
AVERAGE(COUNT(Orders) BY Orders[Customer] WHERE COUNT(Orders) > 1 AND Orders[Units] > 2)
MAX(AVERAGE(revenue BY Shops[Shop]) BY Shops[Region])
COUNTUNIQUE(Shops[Shop] WHERE revenue > 1000)
COUNT(revenue BY Shops[Shop])
`
  .trim()
  .split('\n');

test('every word of the language goes through the menus and back', async () => {
  const engine = await createMetrics(wasm);
  engine.model(`${MODEL}\nstages Shops[Region] "North" > "East"`);
  for (const table of tables()) engine.table(table);
  for (const words of WORDS) {
    const line = `shown = ${words}`;
    assert.equal(engine.describe(line).problem, undefined, words);
    const read = engine.read(line);
    const { is } = read.metric as { is: Expr };
    const back = through(is);
    assert.ok(same(back, is), `${words}: ${JSON.stringify(back)}`);
    assert.equal(engine.write({ metric: { name: 'shown', is: back } }), engine.write(read));
  }
});

test('the random questions of the engine keep their answers', async () => {
  const sets = JSON.parse(
    readFileSync(
      here('../../../vendor/canvas-design/engine/crates/canvas-metrics/tests/random.json'),
      'utf8',
    ),
  );
  let [count, others] = [0, 0];
  for (const { model, tables, cases } of sets) {
    const engine = await createMetrics(wasm);
    engine.model(model.join('\n'));
    for (const table of tables) engine.table(table);
    for (const { question } of cases) {
      const metrics = question.metrics.map((one: { name: string; is: string }) => {
        const { is } = engine.read(`m = ${one.is}`).metric as { is: Expr };
        const back = through(is);
        count += 1;
        if (!same(back, is)) others += 1;
        return { ...one, is: engine.write({ metric: { name: 'm', is: back } }).slice(4) };
      });
      assert.deepEqual(answer(engine, { ...question, metrics }), answer(engine, question));
    }
  }
  assert.ok(count > 100);
  // A list of one value is written as that value, and nothing else changes.
  assert.ok(others < count / 10, `${others} of ${count}`);
});

function answer(engine: Awaited<ReturnType<typeof createMetrics>>, question: object): unknown {
  try {
    const { rows, total } = engine.ask(question as Parameters<typeof engine.ask>[0]);
    return { rows, total };
  } catch (failed) {
    return (failed as { problem?: { code?: string } }).problem?.code ?? String(failed);
  }
}
