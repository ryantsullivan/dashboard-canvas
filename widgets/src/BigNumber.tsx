// One number to read at a glance, and how it moved. `numberQuestion` asks for what this shows.
import type { CSSProperties } from 'react';
import { Tooltip } from '@canvas/design';
import { ArrowDown, ArrowUp } from '@canvas/design/icons';
import { Answered, Says } from './Answered.tsx';
import type { MetricAnswer, MetricFormat, MetricNote, MetricValue } from '@canvas/design/metrics';
import { COMPARED, type Against, type Asked, type ColumnLook, type Moved } from './questions.ts';
import { numbersOf, type Settings } from './settings.ts';
import { holdsAnyway } from './rules.ts';
import {
  ERRORS,
  dataTo,
  dayText,
  isError,
  numberText,
  sharedShort,
  sharedText,
  shortText,
  type Numbers,
} from './text.ts';

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const THAN = { last_year: 'on last year', previous_period: 'on the period before' };
/** Less than 1% of what it was is neither good nor bad news, so it has no color. */
const isTiny = (part: number) => Math.abs(part) < 0.01;
const WAS = { last_year: 'Last year', previous_period: 'The period before' };

export function BigNumber({
  asked,
  against,
  settings = {},
  money,
  look,
  moved,
}: {
  asked: Asked;
  /** The same as in its question. */
  against?: Against;
  /** `numbers.decimals` and `numbers.unit`. */
  settings?: Settings;
  money?: string;
  /** The format of a number that is only in this widget's sentence. A metric of the model brings its own. */
  look?: ColumnLook;
  /** For a question with a metric of its own that says how the number moved. */
  moved?: Moved;
}) {
  const numbers: Numbers = { ...numbersOf(settings), money };
  return (
    <Answered asked={asked} className="db-number">
      {(answer) => (
        <Shown answer={answer} against={against} numbers={numbers} look={look} moved={moved} />
      )}
    </Answered>
  );
}

function Shown({
  answer,
  against,
  numbers,
  look,
  moved,
}: {
  answer: MetricAnswer;
  against?: Against;
  numbers: Numbers;
  look?: ColumnLook;
  moved?: Moved;
}) {
  const value = answer.rows[0]?.[0] ?? null;
  const column = answer.columns[0];
  const own = column && 'metric' in column ? column.metric : undefined;
  const about = { format: look?.format ?? own?.format, good: look?.good ?? own?.good };
  if (value === null) return <Says>Nothing here.</Says>;
  if (isError(value)) return <Says>{ERRORS[value.error]}</Says>;
  // The last day of something is a day, and no number.
  const isNumber = typeof value === 'number';
  const text = isNumber ? shortText(value, about.format, numbers) : dayText(String(value));
  const full = isNumber ? numberText(value, about.format, { money: numbers.money }) : text;
  const big = (
    <strong className="db-big" style={{ '--letters': text.length } as CSSProperties}>
      {text}
    </strong>
  );
  return (
    <>
      {full === text ? big : <Tooltip content={full}>{big}</Tooltip>}
      {against && isNumber ? (
        <Change
          answer={answer}
          against={against}
          format={about.format}
          good={about.good}
          numbers={numbers}
        />
      ) : (
        <Uneven answer={answer} />
      )}
      <Shared answer={answer} />
      {moved && (
        <OwnChange
          moved={moved}
          value={answer.rows[0]?.at(-1) ?? null}
          of={isNumber ? value : undefined}
          isShare={about.format?.kind === 'percent'}
          numbers={numbers}
        />
      )}
    </>
  );
}

/** How the number moved, as a metric of its own says it. */
function OwnChange({
  moved: { than, format, good },
  value,
  of,
  isShare,
  numbers,
}: {
  moved: Moved;
  value: MetricValue;
  /** The number that moved, and whether it is a percentage. */
  of?: number;
  isShare: boolean;
  numbers: Numbers;
}) {
  if (isError(value))
    return (
      <p className="db-change">
        {value.error === 'needs_period' ? 'Pick dates to compare.' : ERRORS[value.error]}
      </p>
    );
  if (typeof value !== 'number') return <p className="db-change">Nothing to compare with.</p>;
  // A percentage beside an amount is growth, which is a part already. Points beside a rate are not: half a point more is much
  // for a rate of 1%.
  const part = format?.kind === 'percent' && !isShare ? value : of ? value / of : undefined;
  const by = shortText(Math.abs(value), format, numbers);
  return (
    <p className="db-change">
      <By by={by} up={value > 0} good={part !== undefined && isTiny(part) ? undefined : good} />{' '}
      {than}
    </p>
  );
}

function By({ by, up, good }: { by: string; up: boolean; good?: 'up' | 'down' }) {
  if (!/[1-9]/.test(by)) return <b>No change</b>;
  const Arrow = up ? ArrowUp : ArrowDown;
  return (
    <b data-good={good && ((good === 'up') === up ? 'yes' : 'no')}>
      <Arrow size={14} aria-hidden="true" />
      <span className="dc-sr-only">{up ? 'Up' : 'Down'} </span>
      {by}
    </b>
  );
}

/** Notes that one of two tables ends or begins too early or late for the other. */
const UNEVEN: string[] = ['uneven_end', 'uneven_start'];
const unevenIn = (answer: MetricAnswer) => answer.notes.find((note) => UNEVEN.includes(note.code));
const shortOf = (note: MetricNote) => dataTo(note) ?? 'different dates';

/** The same where there is no change to say it beside. */
function Uneven({ answer }: { answer: MetricAnswer }) {
  const uneven = unevenIn(answer);
  if (!uneven) return null;
  return (
    <Tooltip content={uneven.message}>
      <p className="db-change">
        {capital(shortOf(uneven))}
        <span className="dc-sr-only">. {uneven.message}</span>
      </p>
    </Tooltip>
  );
}

/** That it counts some rows more than once, such as the sales of a customer with two tags. */
function Shared({ answer }: { answer: MetricAnswer }) {
  const note = answer.notes.find(({ code }) => code === 'overlap');
  if (!note) return null;
  return (
    <Tooltip content={sharedText(note)}>
      <p className="db-change">
        {sharedShort(note)}
        <span className="dc-sr-only">. {sharedText(note)}</span>
      </p>
    </Tooltip>
  );
}

function Change({
  answer,
  against,
  format,
  good,
  numbers,
}: {
  answer: MetricAnswer;
  against: Against;
  format?: MetricFormat;
  good?: 'up' | 'down';
  numbers: Numbers;
}) {
  const of = (name: string) =>
    answer.rows[0]?.[answer.columns.findIndex((c) => 'metric' in c && c.metric.name === name)] ??
    null;
  const [before, difference, change] = COMPARED.map(of);
  if (isError(before))
    return (
      <p className="db-change">
        {before.error === 'needs_period' ? 'Pick dates to compare.' : ERRORS[before.error]}
      </p>
    );
  if (typeof before !== 'number' || typeof difference !== 'number')
    return (
      <>
        <p className="db-change">Nothing to compare with.</p>
        <Uneven answer={answer} />
      </>
    );

  // A share moves by points: from 20% to 30% is not "50% more" to anybody. From 0 there is no percentage either.
  const isShare = format?.kind === 'percent';
  const by =
    isShare || typeof change !== 'number'
      ? isShare
        ? `${numberText(Math.abs(difference) * 100, { kind: 'number', places: format.places ?? 1 })} points`
        : shortText(Math.abs(difference), format, numbers)
      : numberText(Math.abs(change), { kind: 'percent' });
  const isEarlier = typeof against === 'string';
  const than = isEarlier ? THAN[against] : `against ${against.label}`;
  const was = `${isEarlier ? WAS[against] : capital(against.label)}: ${numberText(before, format, { money: numbers.money })}`;
  const part = answer.notes.find((note) => note.code === 'part_period')?.message;
  const uneven = unevenIn(answer);
  // Of unequal days nobody can say whether it is good, unless it is clear whatever the missing ones bring.
  const isClear =
    !uneven ||
    (!!uneven.lacks && holdsAnyway(before + difference, before, difference < 0, uneven.lacks));
  const hasColor = isClear && !(typeof change === 'number' && isTiny(change));
  return (
    <Tooltip
      content={
        <>
          {was}
          {part && <span className="db-aside">{part}</span>}
          {uneven && <span className="db-aside">{uneven.message}</span>}
        </>
      }
    >
      <p className="db-change">
        <By by={by} up={difference > 0} good={hasColor ? good : undefined} /> {than}
        {uneven ? `, ${shortOf(uneven)}` : part && isEarlier && ', same days'}
        <span className="dc-sr-only">
          . {was}.{uneven && ` ${uneven.message}`}
        </span>
      </p>
    </Tooltip>
  );
}
