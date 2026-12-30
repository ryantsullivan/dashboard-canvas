// The values that a condition compares with, taken from the data, so that none has to be typed.
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { Checkbox, IconButton, Range } from '@canvas/design';
import { ArrowLeft, ArrowRight, Minus, Plus } from '@canvas/design/icons';
import { useHere, type Choice } from './about.ts';
import { ChipPanel, LONG, Row, alongList } from './Choose.tsx';
import { HOLE, isLiteral, num, same, splitField, type Expr, type Literal } from './formula.ts';
import { CALENDAR } from './naming.ts';
import type { Sort } from './words.ts';

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

function dayText(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function valueText(x: Expr, choices: Choice[] = []): string {
  const found = choices.find(({ literal }) => same(literal, x));
  if (found) return found.name;
  if ('number' in x) return x.number || 'Choose';
  if ('text' in x) return x.text || 'Blank';
  if ('bool' in x) return x.bool ? 'Yes' : 'No';
  if ('date' in x) return dayText(x.date);
  if ('month' in x) return dayText(x.month).replace(/^\d+ /, '');
  return 'Choose';
}

function List({
  name,
  choices,
  picked,
  several,
  onPick,
}: {
  name: string;
  choices: Choice[];
  picked: Expr[];
  several: boolean;
  onPick: (picked: Literal[]) => void;
}) {
  const [typed, setTyped] = useState('');
  const letters = typed.trim().toLowerCase();
  // What is picked and no longer in the data stays in sight.
  const gone = picked
    .filter(isLiteral)
    .filter((x) => !choices.some(({ literal }) => same(literal, x)))
    .map((literal) => ({ literal, name: valueText(literal) }));
  const shown = [...gone, ...choices].filter((one) => one.name.toLowerCase().includes(letters));
  const isOn = (x: Literal) => picked.some((one) => same(one, x));
  return (
    <div className="dm-list" role="group" aria-label={name} onKeyDown={alongList}>
      {choices.length > LONG && (
        <input
          type="search"
          className="dc-field"
          aria-label={`Find in ${name}`}
          placeholder="Find"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      )}
      <div className="dm-choices">
        {shown.map(({ literal, name }) =>
          several ? (
            <Checkbox
              key={JSON.stringify(literal)}
              checked={isOn(literal)}
              onChange={(on) => {
                const rest = picked.filter(isLiteral).filter((one) => !same(one, literal));
                onPick(on ? [...rest, literal] : rest);
              }}
            >
              {name}
            </Checkbox>
          ) : (
            <Row
              key={JSON.stringify(literal)}
              isOn={isOn(literal)}
              onPress={() => onPick([literal])}
            >
              {name}
            </Row>
          ),
        )}
        {!shown.length && <p className="dm-says">Nothing found.</p>}
      </div>
    </div>
  );
}

/** Round numbers to begin with, where the data does not say how large it could be. */
const USUAL = ['1', '2', '5', '10', '12', '100', '1000'];

const isNumber = (text: string) => /^-?\d+(\.\d+)?$/.test(text);
const tidy = (n: number) => {
  const text = String(Number(n.toPrecision(12)));
  return /e/.test(text) ? n.toFixed(9).replace(/\.?0+$/, '') : text;
};

/** A step that moves the number a little: a hundredth of the way, and a round one. */
function stepFor(low: number, high: number): number {
  const rough = (high - low) / 100 || 1;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const round = [1, 2, 5, 10].map((n) => n * ten).find((n) => n >= rough * (1 - 1e-9)) ?? 1;
  return Number.isInteger(low) && Number.isInteger(high) ? Math.max(1, round) : round;
}

/** A number to choose: by a step, along a slider, from the usual ones, or typed. */
export function NumberPanel({
  name,
  value,
  ends,
  usual = USUAL,
  least,
  onPick,
  onDone,
}: {
  name: string;
  value: string;
  ends?: [number, number] | null;
  usual?: string[];
  /** For what counts something, such as days: whole numbers from here on. */
  least?: number;
  onPick: (value: string) => void;
  onDone: () => void;
}) {
  // While it is typed or dragged it is only here, so that one drag is one step to undo.
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? value;
  const [low, high] = ends ?? [0, 0];
  const isWide = high > low;
  const step = isWide ? stepFor(low, high) : 1;
  const first = isWide ? Math.floor(low / step) * step : 0;
  const last = isWide ? Math.ceil(high / step) * step : 0;
  const fits = (text: string) =>
    isNumber(text) && (least === undefined || (Number.isInteger(+text) && +text >= least));
  const take = (text: string) => {
    const clean = text.trim().replace(/,/g, '');
    if (fits(clean) && clean !== value) onPick(clean);
    if (fits(clean)) setTyped(null);
    return fits(clean);
  };
  const by = (n: number) => {
    const from = isNumber(shown) ? +shown : isWide ? (low + high) / 2 : (least ?? 0) - n;
    const next = isWide && !isNumber(shown) ? Math.round(from / step) * step : from + n;
    if (least !== undefined && next < least) return;
    take(tidy(next));
  };
  return (
    <div className="dm-number">
      <div className="dm-stepper">
        <IconButton size="sm" label="Less" onClick={() => by(-step)}>
          <Minus size={14} aria-hidden="true" />
        </IconButton>
        <input
          className="dc-field"
          data-first
          inputMode="decimal"
          aria-label={name}
          aria-invalid={typed !== null && !fits(typed.trim().replace(/,/g, '')) ? true : undefined}
          value={shown}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={() => typed !== null && !take(typed) && setTyped(null)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (take(shown)) onDone();
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              by(e.key === 'ArrowUp' ? step : -step);
            }
          }}
        />
        <IconButton size="sm" label="More" onClick={() => by(step)}>
          <Plus size={14} aria-hidden="true" />
        </IconButton>
      </div>
      {isWide && (
        <Range
          label={`${name}, along a line`}
          min={first}
          max={last}
          step={step}
          value={isNumber(shown) ? +shown : (first + last) / 2}
          onChange={(e) => setTyped(tidy(+e.target.value))}
          onPointerUp={() => typed !== null && take(typed)}
          onKeyUp={() => typed !== null && take(typed)}
        />
      )}
      {!isWide && (
        <div className="dm-usual" role="group" aria-label="Usual numbers">
          {usual.map((one) => (
            <button
              key={one}
              type="button"
              className="dm-chip"
              aria-pressed={one === value}
              onClick={() => {
                take(one);
                onDone();
              }}
            >
              {one}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const DAY = 864e5;
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
const timeOf = (day: string) => Date.parse(`${day}T00:00:00Z`);
const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/** A month of days, and one press picks one. */
function DayPanel({ day, onPick }: { day: string; onPick: (day: string) => void }) {
  const [at, setAt] = useState(day);
  const grid = useRef<HTMLDivElement>(null);
  const month = useId();
  const first = timeOf(`${at.slice(0, 7)}-01`);
  const start = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY;
  const [year, number] = at.split('-').map(Number) as [number, number];
  const turn = (by: number) => {
    const length = new Date(Date.UTC(year, number - 1 + by + 1, 0)).getUTCDate();
    setAt(dayOf(Date.UTC(year, number - 1 + by, Math.min(+at.slice(8), length))));
  };
  const go = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!by) return;
    e.preventDefault();
    const next = dayOf(timeOf(at) + by * DAY);
    setAt(next);
    setTimeout(() => grid.current?.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus());
  };
  return (
    <div className="dm-days">
      <div className="dm-stepper">
        <IconButton size="sm" label="Month before" onClick={() => turn(-1)}>
          <ArrowLeft size={14} aria-hidden="true" />
        </IconButton>
        <span id={month} aria-live="polite">
          {MONTHS[number - 1]} {year}
        </span>
        <IconButton size="sm" label="Month after" onClick={() => turn(1)}>
          <ArrowRight size={14} aria-hidden="true" />
        </IconButton>
      </div>
      <div ref={grid} className="dm-month" role="group" aria-labelledby={month} onKeyDown={go}>
        {WEEK.map((name) => (
          <span key={name} aria-hidden="true">
            {name}
          </span>
        ))}
        {Array.from({ length: 42 }, (_, i) => dayOf(start + i * DAY))
          .filter((one, i) => i < 35 || one.slice(0, 7) <= at.slice(0, 7))
          .map((one) => (
            <button
              key={one}
              type="button"
              data-day={one}
              data-first={one === at || undefined}
              data-aside={one.slice(0, 7) !== at.slice(0, 7) || undefined}
              aria-label={dayText(one)}
              aria-pressed={one === day}
              tabIndex={one === at ? 0 : -1}
              onClick={() => onPick(one)}
            >
              {+one.slice(8)}
            </button>
          ))}
      </div>
    </div>
  );
}

/** Letters to look for, with the words that the data has. */
function WordsPanel({
  name,
  value,
  choices,
  onPick,
  onDone,
}: {
  name: string;
  value: string;
  choices: Choice[];
  onPick: (value: string) => void;
  onDone: () => void;
}) {
  const [typed, setTyped] = useState(value);
  const words = [...new Set(choices.flatMap((one) => one.name.split(/\s+/)))]
    .filter((word) => word.toLowerCase().includes(typed === value ? '' : typed.toLowerCase()))
    .slice(0, 30);
  const take = (text: string) => text.trim() && text.trim() !== value && onPick(text.trim());
  return (
    <div className="dm-list" onKeyDown={alongList}>
      <input
        className="dc-field"
        aria-label={name}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={() => take(typed)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          take(typed);
          onDone();
        }}
      />
      <div className="dm-choices">
        {words.map((word) => (
          <Row
            key={word}
            isOn={word === value}
            onPress={() => {
              onPick(word);
              onDone();
            }}
          >
            {word}
          </Row>
        ))}
      </div>
    </div>
  );
}

/** One value beside a comparison, or several of a list. */
export function ValueChip({
  name,
  left,
  sort,
  table,
  picked,
  as,
  onPick,
  instead,
}: {
  name: string;
  /** What it is compared with, which says what can be chosen. */
  left: Expr;
  sort: Sort;
  /** The table whose rows are added up. */
  table?: string;
  picked: Expr[];
  as: 'several' | 'one' | 'letters';
  onPick: (picked: Expr[]) => void;
  /** Something that is worked out takes the place of a value. */
  instead?: { title: string; run: () => void };
}) {
  const { about, editable } = useHere();
  const field = 'field' in left ? left.field : null;
  const isCalendar = !!field && splitField(field).table === CALENDAR;
  // Days and amounts have too many values for a list.
  const isListed =
    !!field && (sort === 'text' || (isCalendar && splitField(field).field !== 'Date'));
  const choices = isListed ? about.choices(field, table) : [];
  const isOpen = picked.some((x) => 'hole' in x) || !picked.length;
  const text = picked.map((x) => valueText(x, choices)).join(', ');
  // Where values cannot be ticked, the last one is the one to choose, and more come one after the other.
  const others = as === 'several' && !isListed ? picked.slice(0, -1) : [];
  const first = (others.length ? picked.at(-1) : picked[0]) ?? HOLE;
  const number = 'number' in first ? first.number : '';
  return (
    <ChipPanel name={name} text={text || 'Choose'} isOpen={isOpen} disabled={!editable}>
      {(close) => {
        const one = (x: Literal) => {
          onPick([...others, x]);
          close();
        };
        return (
          <>
            {as === 'letters' ? (
              <WordsPanel
                name={name}
                value={'text' in first ? first.text : ''}
                choices={choices}
                onPick={(text) => onPick([{ text }])}
                onDone={close}
              />
            ) : isListed ? (
              <List
                name={name}
                choices={choices}
                picked={picked}
                several={as === 'several'}
                onPick={(all) => {
                  onPick(all.length ? all : [HOLE]);
                  if (as === 'one') close();
                }}
              />
            ) : sort === 'date' ? (
              <DayPanel
                day={
                  'date' in first
                    ? first.date
                    : lastDay(isCalendar || !field ? about.days(table) : about.ends(field))
                }
                onPick={(date) => one({ date })}
              />
            ) : sort === 'bool' ? (
              <div className="dm-list" role="group" aria-label={name} onKeyDown={alongList}>
                {[true, false].map((yes) => (
                  <Row
                    key={String(yes)}
                    isOn={same(first, { bool: yes })}
                    onPress={() => one({ bool: yes })}
                  >
                    {yes ? 'Yes' : 'No'}
                  </Row>
                ))}
              </div>
            ) : sort === 'text' ? (
              <WordsPanel
                name={name}
                value={'text' in first ? first.text : ''}
                choices={[]}
                onPick={(text) => onPick([{ text }])}
                onDone={close}
              />
            ) : (
              <NumberPanel
                name={name}
                value={number}
                ends={field ? numbers(about.ends(field)) : around(left, about)}
                onPick={(value) => onPick([...others, num(value)])}
                onDone={close}
              />
            )}
            {as === 'several' && !isListed && sort !== 'text' && !isOpen && (
              <div className="dm-list">
                {others.length > 0 && (
                  <List name={name} choices={[]} picked={picked} several onPick={onPick} />
                )}
                <Row onPress={() => onPick([...picked, HOLE])}>Another value too</Row>
              </div>
            )}
            {instead && (
              <>
                <hr className="dc-menu-separator" />
                <Row
                  onPress={() => {
                    close();
                    instead.run();
                  }}
                >
                  {instead.title}
                </Row>
              </>
            )}
          </>
        );
      }}
    </ChipPanel>
  );
}

const lastDay = (ends: [unknown, unknown] | null): string =>
  typeof ends?.[1] === 'string' ? ends[1].slice(0, 10) : dayOf(Date.now());

const numbers = (ends: [unknown, unknown] | null): [number, number] | null =>
  typeof ends?.[0] === 'number' && typeof ends[1] === 'number' ? [ends[0], ends[1]] : null;

/** A metric has no smallest and largest value of its own, so it goes from 0 to twice what it is now. */
function around(left: Expr, about: ReturnType<typeof useHere>['about']): [number, number] | null {
  const is = about.text(left);
  const now = is && about.first({ metrics: [{ name: 'shown_now', is }] })?.[0];
  if (typeof now !== 'number' || now === 0) return null;
  const far = 2 * (Math.abs(now) >= 10 ? Math.ceil(Math.abs(now)) : Math.abs(now));
  return now < 0 ? [-far, 0] : [0, far];
}
