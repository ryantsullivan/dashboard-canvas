import { MetricsError, type MetricQuestion, type PageMetrics } from '@canvas/design/metrics';
import type { Asked } from '../src';

export function ask(metrics: PageMetrics, question: MetricQuestion): Asked {
  try {
    return { answer: metrics.ask(question) };
  } catch (error) {
    if (error instanceof MetricsError) return { problem: error.problem };
    throw error;
  }
}
