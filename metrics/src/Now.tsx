// The number of a metric as it stands.
import { useMemo, useState } from 'react';
import type { MetricNote, MetricValue } from '@canvas/design/metrics';
import { nameText, numberText } from '@dashboard-canvas/widgets';
import type { About } from './about.ts';
import type { Format, Metric as Parts } from './formula.ts';

/** The number for everything, or for the last year where it needs one. */
interface Found {
  value: MetricValue;
  /** The year that it is for, where it needs one. */
  period?: string;
  notes: MetricNote[];
}

export function Now({
  metric,
  about,
  isWaiting,
}: {
  metric: Parts;
  about: About;
  isWaiting: boolean;
}) {
  const found = useMemo((): Found | null => {
    const is = about.text(metric.is);
    if (is === null) return null;
    const metrics = [{ name: 'shown_now', is }];
    try {
      const { rows, notes } = about.engine.ask({ metrics });
      const value = rows[0]?.[0] ?? null;
      if (!needsPeriod(value)) return { value, notes };
      const by = about.engine.ask({ metrics, by: ['Calendar[Year]'] });
      const last = by.rows.at(-1);
      return last ? { value: last[1]!, period: nameText(last[0]!), notes: by.notes } : null;
    } catch {
      // What is wrong stands beside the line.
      return null;
    }
  }, [about, metric.is]);
  // The last number stays while a word is still to be chosen.
  const [kept, setKept] = useState(found);
  if (found && found !== kept) setKept(found);
  const now = found ?? kept;
  if (isWaiting && !now) return <p className="dm-now">–</p>;
  return (
    <div className="dm-number-now" aria-live="polite" data-waiting={isWaiting || undefined}>
      <p className="dm-now">{now ? valueNow(now.value, metric.format, about.money) : '–'}</p>
      {isWaiting ? (
        <p className="dm-says">Choose what is missing.</p>
      ) : (
        now && (
          <>
            {/* The page beside it can show another number, for what is picked there. */}
            <p className="dm-says">{now.period ?? 'All dates'}, without filters</p>
            {now.notes.map((note) => (
              <p key={note.code} className="dm-says">
                {note.message}
              </p>
            ))}
          </>
        )
      )}
    </div>
  );
}

const needsPeriod = (value: MetricValue) =>
  typeof value === 'object' && value !== null && 'error' in value && value.error === 'needs_period';

function valueNow(value: MetricValue, format?: Format, money?: string): string {
  if (typeof value === 'number') return numberText(value, format, { money });
  if (typeof value === 'object' && value && 'error' in value)
    return value.error === 'divided_by_zero' ? 'Divided by zero' : 'An error in the data';
  return nameText(value);
}
