// What every widget does with what came of its question: an answer, a refusal in a sentence, or still nothing.
import type { ReactNode } from 'react';
import { Tooltip } from '@canvas/design';
import type { MetricAnswer, MetricError } from '@canvas/design/metrics';
import type { Asked } from './questions.ts';
import { ERRORS } from './text.ts';

export function Answered({
  asked: { answer, problem, waiting },
  className,
  children,
}: {
  asked: Asked;
  className: string;
  children: (answer: MetricAnswer) => ReactNode;
}) {
  if (problem) return <Says>{problem.message}</Says>;
  return (
    <div className={className} data-waiting={waiting || undefined} aria-busy={waiting || !answer}>
      {answer && children(answer)}
    </div>
  );
}

/** A quiet sentence where there is nothing to show. */
export const Says = ({ children }: { children: ReactNode }) => (
  <p className="db-says">{children}</p>
);

/** In place of a number that cannot be worked out. The reason is there for the pointer and for a screen reader. */
export const Failed = ({ error }: { error: MetricError }) => (
  <Tooltip content={ERRORS[error]}>
    <span className="db-failed">
      Error<span className="dc-sr-only">. {ERRORS[error]}</span>
    </span>
  </Tooltip>
);
