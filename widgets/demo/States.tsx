import { useState, type ReactNode } from 'react';
import type { MetricQuestion, MetricValue, PageMetrics } from '@canvas/design/metrics';
import {
  BigNumber,
  DataTable,
  DateFilter,
  SearchFilter,
  Slider,
  containsFilter,
  endsQuestion,
  spanFilter,
  type Span,
  Filter,
  choicesQuestion,
  numberQuestion,
  type Against,
  type DatePick,
} from '../src';
import { ask } from './asking.ts';
import { DAY } from './data.ts';

function Box({ id, wide, children }: { id: string; wide?: boolean; children: ReactNode }) {
  return (
    <section data-pattern={id} data-wide={wide || undefined} className="shown">
      <h2>{id.replace(/-/g, ' ')}</h2>
      <div>{children}</div>
    </section>
  );
}

const JUNE = 'Calendar[Month] = 2026-06';
const SHOP = 'Shops[Shop]';

export function States({ metrics }: { metrics: PageMetrics }) {
  const [picked, setPicked] = useState<MetricValue[]>(['Harbour', 'Nowhere']);
  const [dates, setDates] = useState<DatePick | null>({ from: '2026-05-10', to: '2026-06-03' });
  const [span, setSpan] = useState<Span | null>({ from: 20, to: 60 });
  const [typed, setTyped] = useState('mill');
  const SOLD = 'Sales[Orders]';
  const named = containsFilter(SHOP, typed);
  const about = (question: MetricQuestion) => ask(metrics, question);
  const number = (metric: string, where: string[], against?: Against) => (
    <BigNumber asked={about(numberQuestion(metric, { against, where }))} against={against} />
  );
  const shops = choicesQuestion(SHOP, 'revenue');
  const table = (question: Partial<MetricQuestion>): MetricQuestion => ({
    metrics: ['revenue', 'orders'],
    by: [SHOP],
    where: [JUNE],
    ...question,
  });
  const broken = { name: 'per_nothing', is: 'revenue / (orders - orders)' };
  return (
    <main className="states">
      <h1>States</h1>
      <Box id="up-to-the-same-day">{number('revenue', [JUNE], 'last_year')}</Box>
      <Box id="a-share">{number('margin', [JUNE], 'previous_period')}</Box>
      <Box id="a-target-for-longer">
        {number('revenue', [JUNE], { metric: 'target', label: 'target' })}
      </Box>
      <Box id="longer-in-one-number">{number('gap', [JUNE])}</Box>
      <Box id="less-is-good">{number('cost', [JUNE], 'previous_period')}</Box>
      {(
        [
          ['hardly-grown', 'revenue', '0.004 * revenue / revenue', 'percent'],
          ['hardly-more', 'revenue', '0.004 * revenue', 'currency'],
          ['points-of-a-small-rate', 'cost / revenue / 50', '0.004 * revenue / revenue', 'percent'],
        ] as const
      ).map(([id, is, by, kind]) => (
        <Box key={id} id={id}>
          <BigNumber
            asked={about({
              metrics: [
                { name: 'shown', is },
                { name: 'moved', is: by },
              ],
              where: [JUNE],
            })}
            look={{
              label: 'Shown',
              format: { kind: id === 'points-of-a-small-rate' ? 'percent' : 'currency' },
            }}
            moved={{ than: 'on last month', format: { kind }, good: 'up' }}
          />
        </Box>
      ))}
      <Box id="all-dates">{number('revenue', [], 'last_year')}</Box>
      <Box id="nothing-earlier">
        {number('revenue', ['Calendar[Month] = 2024-03'], 'last_year')}
      </Box>
      <Box id="nothing-here">{number('revenue', [`${SHOP} = "Nowhere"`])}</Box>
      <Box id="refused">{number('sales', [JUNE])}</Box>
      <Box id="cannot-divide">
        <BigNumber asked={about({ metrics: [broken], where: [JUNE] })} />
      </Box>
      <Box id="in-thousands">
        <BigNumber
          asked={about(numberQuestion('orders', { where: [JUNE] }))}
          settings={{ 'numbers.unit': 'thousands', 'numbers.decimals': 2 }}
        />
      </Box>
      <Box id="waiting">
        <BigNumber
          asked={{ ...about(numberQuestion('orders', { where: [JUNE] })), waiting: true }}
        />
      </Box>
      <Box id="a-list" wide>
        <Filter name="Shop" asked={about(shops)} picked={picked} onPick={setPicked} as="list" />
      </Box>
      <Box id="a-menu">
        <Filter name="Shop" asked={about(shops)} picked={picked} onPick={setPicked} />
      </Box>
      <Box id="own-dates">
        <DateFilter pick={dates} onPick={setDates} day={DAY} dates={null} />
      </Box>
      <Box id="a-slider">
        <Slider
          name="Orders a day"
          asked={about(endsQuestion(SOLD))}
          span={span}
          onPick={setSpan}
        />
      </Box>
      <Box id="a-search-box">
        <SearchFilter name="Shop" typed={typed} onType={setTyped} />
      </Box>
      <Box id="what-they-leave" wide>
        <DataTable
          name="Left"
          asked={about(
            table({
              where: [...(span ? [spanFilter(SOLD, span)] : []), ...(named ? [named] : [])],
            }),
          )}
          looks={[{ label: 'Shop' }, { label: 'Revenue, some days' }, { label: 'Orders' }]}
        />
      </Box>
      <Box id="errors-in-cells" wide>
        <DataTable
          name="Errors"
          asked={about(table({ metrics: ['revenue', broken], total: true, limit: 4 }))}
          settings={{ 'cells.Revenue': 'trend' }}
        />
      </Box>
      <Box id="two-groups-and-the-rest" wide>
        <DataTable
          name="Two groups"
          asked={about(
            table({
              by: ['Calendar[Month]', SHOP],
              where: ['Calendar[Date] BETWEEN 2026-02-01 AND 2026-04-30'],
              top: { field: SHOP, count: 2, by: 'revenue', rest: true },
              total: true,
            }),
          )}
          settings={{ 'cells.Revenue': 'color', 'cells.Orders': 'bar' }}
          onPick={() => undefined}
        />
      </Box>
      <Box id="empty-table" wide>
        <DataTable name="Empty" asked={about(table({ where: [`${SHOP} = "Nowhere"`] }))} />
      </Box>
    </main>
  );
}
