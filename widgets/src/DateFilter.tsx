// The dates of a page: the usual ones in a list, and any two days from a calendar.
import { useRef, useState } from 'react';
import { IconButton } from '@canvas/design';
import { ArrowLeft, Check, ChevronRight } from '@canvas/design/icons';
import {
  PRESETS,
  addDays,
  addMonths,
  pickText,
  readDay,
  samePick,
  weekday,
  weeksOf,
  type DatePick,
  type Dates,
} from './dates.ts';
import type { MetricDay } from '@canvas/design/metrics';
import { Popup, alongList } from './Popup.tsx';
import { dayText, daysText } from './text.ts';

export interface DateFilterProps {
  name?: string;
  pick: DatePick | null;
  onPick: (pick: DatePick | null) => void;
  /** The last day of the data. "Last 7 days" ends there. */
  day: MetricDay;
  /** The days that the pick comes to, from `datesOf`. `null` when the data has none for it. */
  dates: Dates | null;
  presets?: readonly DatePick[];
  /** The day on which a week starts, from 0 for Sunday, as the calendar of the model has it. */
  weekStart?: number;
}

export function DateFilter({
  name = 'Dates',
  pick,
  onPick,
  day,
  dates,
  presets = PRESETS,
  weekStart = 0,
}: DateFilterProps) {
  // The data ends before a period that is not over.
  const end = dates && dates.to > day && dates.from <= day ? day : dates?.to;
  const days = dates && end ? daysText(dates.from, end) : 'None in the data';
  return (
    <div className="db-filter">
      <Popup
        name={name}
        says={pickText(pick)}
        isOn={!!pick}
        more={pick && !('from' in pick) ? days : undefined}
      >
        {(close) => {
          const choose = (next: DatePick | null) => {
            onPick(next);
            close();
          };
          return <Choosing {...{ name, pick, presets, day, weekStart, dates }} onPick={choose} />;
        }}
      </Popup>
    </div>
  );
}

function Choosing({
  name,
  pick,
  presets,
  day,
  weekStart,
  dates,
  onPick,
}: Required<Omit<DateFilterProps, 'presets'>> & { presets: readonly DatePick[] }) {
  const [own, setOwn] = useState(false);
  const isOwn = !!pick && !presets.some((one) => samePick(one, pick));
  if (own)
    return (
      <Days
        from={dates?.from}
        to={dates?.to}
        day={day}
        weekStart={weekStart}
        onBack={() => setOwn(false)}
        onPick={(from, to) => onPick({ from, to })}
      />
    );
  const row = (one: DatePick | null) => {
    const on = one ? samePick(one, pick) : !pick;
    return (
      <button
        key={pickText(one)}
        type="button"
        className="dc-menu-item"
        aria-pressed={on}
        onClick={() => onPick(one)}
      >
        <span className="dc-menu-check">{on && <Check size={14} aria-hidden="true" />}</span>
        <span className="dc-menu-label">{pickText(one)}</span>
      </button>
    );
  };
  return (
    <div className="db-presets" role="group" aria-label={name} onKeyDown={alongList}>
      {row(null)}
      {presets.map(row)}
      <hr className="dc-menu-separator" />
      <button
        type="button"
        className="dc-menu-item"
        aria-pressed={isOwn}
        onClick={() => setOwn(true)}
      >
        <span className="dc-menu-check">{isOwn && <Check size={14} aria-hidden="true" />}</span>
        <span className="dc-menu-label">Other dates</span>
        <ChevronRight size={14} className="dc-menu-arrow" aria-hidden="true" />
      </button>
    </div>
  );
}

const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const inOrder = (a: MetricDay, b: MetricDay) => (a <= b ? ([a, b] as const) : ([b, a] as const));

/** Two days, pressed one after the other or typed. The second one finishes it. */
function Days({
  from,
  to,
  day,
  weekStart,
  onBack,
  onPick,
}: {
  from?: MetricDay;
  to?: MetricDay;
  day: MetricDay;
  weekStart: number;
  onBack: () => void;
  onPick: (from: MetricDay, to: MetricDay) => void;
}) {
  /** The first of the two, while the second is chosen. */
  const [first, setFirst] = useState<MetricDay>();
  /** The day that has the keys, and with it the month that shows. */
  const [at, setAt] = useState(to ?? day);
  const grid = useRef<HTMLTableElement>(null);
  const [start, end] = first ? inOrder(first, at) : [from, to];

  const go = (next: MetricDay) => {
    setAt(next);
    requestAnimationFrame(() =>
      grid.current?.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus(),
    );
  };
  const press = (one: MetricDay) => {
    setAt(one);
    if (first) onPick(...inOrder(first, one));
    else setFirst(one);
  };
  const keys = (e: React.KeyboardEvent) => {
    const inWeek = (weekday(at) - weekStart + 7) % 7;
    const next = {
      ArrowLeft: () => addDays(at, -1),
      ArrowRight: () => addDays(at, 1),
      ArrowUp: () => addDays(at, -7),
      ArrowDown: () => addDays(at, 7),
      PageUp: () => addMonths(at, e.shiftKey ? -12 : -1),
      PageDown: () => addMonths(at, e.shiftKey ? 12 : 1),
      Home: () => addDays(at, -inWeek),
      End: () => addDays(at, 6 - inWeek),
    }[e.key];
    if (!next || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    go(next());
  };
  const month = dayText(at).split(' ').slice(1).join(' ');
  return (
    <div className="db-calendar">
      <div className="db-month">
        <IconButton size="sm" label="Back to the list" onClick={onBack} autoFocus>
          <ArrowLeft size={14} />
        </IconButton>
        <DayField
          key={`from ${start}`}
          label="From"
          value={start}
          onDay={(one) => (first ? setFirst(one) : onPick(...inOrder(one, to ?? day)))}
        />
        <span aria-hidden="true">–</span>
        <DayField
          key={`to ${first ? '' : end}`}
          label="To"
          value={first ? undefined : end}
          onDay={(one) => onPick(...inOrder(first ?? from ?? one, one))}
        />
      </div>
      <div className="db-month">
        <IconButton size="sm" label="Month before" onClick={() => setAt(addMonths(at, -1))}>
          <ChevronRight size={14} style={{ rotate: '180deg' }} />
        </IconButton>
        <b aria-live="polite">{month}</b>
        <IconButton size="sm" label="Month after" onClick={() => setAt(addMonths(at, 1))}>
          <ChevronRight size={14} />
        </IconButton>
      </div>
      <table ref={grid} role="grid" aria-label={month} onKeyDown={keys}>
        <thead>
          <tr>
            {WEEK.map((_, i) => WEEK[(i + weekStart) % 7]!).map((name) => (
              <th key={name} scope="col" abbr={name}>
                {name.slice(0, 2)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeksOf(at, weekStart).map((week) => (
            <tr key={week[0]}>
              {week.map((one) => {
                const isIn = !!start && !!end && start <= one && one <= end;
                return (
                  <td
                    key={one}
                    aria-selected={isIn}
                    data-start={one === start || undefined}
                    data-end={one === end || undefined}
                  >
                    <button
                      type="button"
                      data-day={one}
                      data-off={one.slice(0, 7) !== at.slice(0, 7) || undefined}
                      aria-label={dayText(one)}
                      tabIndex={one === at ? 0 : -1}
                      onClick={() => press(one)}
                      onPointerEnter={() =>
                        first && one.slice(0, 7) === at.slice(0, 7) && setAt(one)
                      }
                    >
                      {Number(one.slice(8))}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DayField({
  label,
  value,
  onDay,
}: {
  label: string;
  value?: MetricDay;
  onDay: (day: MetricDay) => void;
}) {
  const was = value ? dayText(value) : '';
  const [typed, setTyped] = useState(was);
  const [isWrong, setWrong] = useState(false);
  return (
    <input
      className="dc-field"
      aria-label={label}
      aria-invalid={isWrong || undefined}
      placeholder={label}
      spellCheck={false}
      value={typed}
      onChange={(e) => {
        setTyped(e.target.value);
        setWrong(false);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const day = readDay(typed);
        if (day) onDay(day);
        else setWrong(true);
      }}
    />
  );
}
