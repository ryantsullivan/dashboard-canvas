// The ends of a slider, and the filters of a slider and a search box.
import type { MetricField, MetricFilter, MetricQuestion } from '@canvas/design/metrics';

export interface Span {
  from: number;
  to: number;
}

/** What has to be known to draw a slider: the smallest and the largest value of its field. */
export const endsQuestion = (field: MetricField, where: MetricFilter[] = []): MetricQuestion => ({
  metrics: [
    { name: 'shown_low', is: `MIN(${field})` },
    { name: 'shown_high', is: `MAX(${field})` },
  ],
  where,
});

/** Round ends with everything between them, and about a hundred steps, each a round number. */
export function endsOf(low: number, high: number): Span & { step: number } {
  const wide = high - low;
  const isWhole = Number.isInteger(low) && Number.isInteger(high);
  const rough = wide / 100 || 1;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const round = [1, 2, 5, 10].map((n) => n * ten).find((n) => n >= rough * (1 - 1e-9))!;
  const step = isWhole ? Math.max(1, round) : round;
  return {
    from: tidy(Math.floor(low / step) * step),
    to: tidy(Math.ceil(high / step) * step),
    step,
  };
}

/** 0.1 + 0.2 is 0.3. */
export const tidy = (n: number): number => Number(n.toPrecision(12));

export const spanFilter = (field: MetricField, { from, to }: Span): MetricFilter =>
  `${field} BETWEEN ${written(from)} AND ${written(to)}`;

/** The language has no 1e-7. */
const written = (n: number) => (/e/.test(String(n)) ? n.toFixed(9) : String(n));

/** Capitals make no difference. Nothing typed is no filter. */
export const containsFilter = (field: MetricField, typed: string): MetricFilter | null =>
  typed.trim() ? `${field} CONTAINS "${typed.trim().replace(/"/g, '""')}"` : null;
