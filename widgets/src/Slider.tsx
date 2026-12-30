// A filter from one number to another, with a handle for each end.
import type { CSSProperties } from 'react';
import { Range } from '@canvas/design';
import { Answered, Says } from './Answered.tsx';
import { endsOf, type Span } from './ends.ts';
import type { MetricFormat } from '@canvas/design/metrics';
import type { Asked } from './questions.ts';
import { numberText, placesFor } from './text.ts';

export interface SliderProps {
  /** The name of its field. */
  name: string;
  /** What `endsQuestion` gave, asked with the other filters of the page and without this one. */
  asked: Asked;
  /** `null` is everything. */
  span: Span | null;
  onPick: (span: Span | null) => void;
  format?: MetricFormat;
  money?: string;
}

export function Slider({ name, asked, span, onPick, format, money }: SliderProps) {
  return (
    <Answered asked={asked} className="db-filter">
      {({ rows: [row] }) => {
        const [low, high] = row ?? [];
        if (typeof low !== 'number' || typeof high !== 'number') return <Says>Nothing here.</Says>;
        const { from: least, to: most, step } = endsOf(low, high);
        // What was picked can lie outside of what the other filters leave.
        const within = (n: number) => Math.min(most, Math.max(least, n));
        const [from, to] = [within(span?.from ?? least), within(span?.to ?? most)];
        const places = placesFor([least, step], format);
        const says = (n: number) => numberText(n, format, { money }, places);
        const pick = (a: number, b: number) =>
          onPick(a <= least && b >= most ? null : { from: a, to: b });
        const part = (n: number) => (most > least ? (n - least) / (most - least) : 0);
        const each = { min: least, max: most, step, disabled: most <= least };
        return (
          <>
            <span className="db-span">
              <span>{name}</span>
              <b>{span ? `${says(span.from)} – ${says(span.to)}` : 'All'}</b>
            </span>
            <div
              className="db-slider"
              style={{ '--from': part(from), '--to': part(to) } as CSSProperties}
              // Two handles at the far end: only the lower one can still move.
              data-end={part(from) > 0.5 || undefined}
            >
              <Range
                {...each}
                label={`${name}, from`}
                value={from}
                aria-valuetext={says(from)}
                onChange={(e) => pick(Math.min(Number(e.target.value), to), to)}
              />
              <Range
                {...each}
                label={`${name}, to`}
                value={to}
                aria-valuetext={says(to)}
                onChange={(e) => pick(from, Math.max(Number(e.target.value), from))}
              />
            </div>
          </>
        );
      }}
    </Answered>
  );
}
