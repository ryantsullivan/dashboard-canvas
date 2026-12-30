// The questions behind the widgets. Everything that is worked out is worked out by the metrics engine, a change
// from last year included, so that a widget only ever shows what an answer says.
import type {
  MetricAnswer,
  MetricField,
  MetricFilter,
  MetricFormat,
  MetricProblem,
  MetricQuestion,
  MetricUnit,
} from '@canvas/design/metrics';

/** What came of a question. */
export interface Asked {
  answer?: MetricAnswer;
  /** The question was refused. It shows in place of an answer. */
  problem?: MetricProblem;
  /** A newer question is on its way. What is there stays, a little fainter. */
  waiting?: boolean;
}

/** What a big number is compared with. */
export type Against =
  | 'last_year'
  | 'previous_period'
  /** Another metric or a formula, by the name that ends "7.1% against …". */
  | { metric: string; label: string };

/** A metric that says by itself how the number moved. It is the last one of the question. */
export interface Moved {
  /** What stands after the number: "on last year". */
  than: string;
  format?: MetricFormat;
  good?: 'up' | 'down';
}

/** What the sentence says about a column of an answer: `columns` of a `Drawing` in `crates/dash-sentence`. */
export interface ColumnLook {
  label: string;
  format?: MetricFormat;
  good?: 'up' | 'down';
}

const EARLIER = { last_year: 'AT LAST YEAR', previous_period: 'AT PREVIOUS PERIOD' };

/** The columns that `BigNumber` reads beside the number. No model has names like these. */
export const COMPARED = ['shown_before', 'shown_difference', 'shown_change'] as const;

export function numberQuestion(
  metric: MetricQuestion['metrics'][number],
  {
    against,
    moved,
    where = [],
  }: { against?: Against; moved?: MetricQuestion['metrics'][number]; where?: MetricFilter[] } = {},
): MetricQuestion {
  const last = moved ? [moved] : [];
  if (!against) return { metrics: [metric, ...last], where };
  // A formula in brackets, so that what comes after it is about all of it.
  const now = typeof metric === 'string' ? metric : `(${metric.is})`;
  const before = `(${typeof against === 'string' ? `${now} ${EARLIER[against]}` : against.metric})`;
  const [was, difference, change] = COMPARED;
  return {
    metrics: [
      metric,
      { name: was, is: before },
      { name: difference, is: `${now} - ${before}` },
      // From what it was without its sign, or a loss that shrinks would count as a fall.
      { name: change, is: `(${now} - ${before}) / ABS${before}` },
      ...last,
    ],
    where,
  };
}

/** What can be picked of a field. `of` is any metric that the field can divide. */
export const choicesQuestion = (
  field: MetricField,
  of: MetricQuestion['metrics'][number],
  {
    each,
    where = [],
    limit = 1000,
  }: { each?: MetricUnit; where?: MetricFilter[]; limit?: number } = {},
): MetricQuestion => ({
  metrics: [of],
  by: [each ? { field, each } : field],
  where,
  limit,
});
