// An answer as a table. Its header and its total stay in view, and a press on a header asks for another order: the
// metrics engine puts the rows in order, since the page may not have all of them.
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Button, Tooltip } from '@canvas/design';
import { ArrowDown, ArrowUp } from '@canvas/design/icons';
import { Answered, Failed, Says } from './Answered.tsx';
import type {
  MetricAnswer,
  MetricColumn,
  MetricDay,
  MetricFilter,
  MetricValue,
} from '@canvas/design/metrics';
import { nextOrder, type Order } from './picks.ts';
import type { Asked, ColumnLook } from './questions.ts';
import { cssColor, holdsAnyway, readRule, rulesOf, type Lacks } from './rules.ts';
import { cellsOf, numbersOf, type InCells, type Settings } from './settings.ts';
import {
  BLANK,
  columnName,
  isError,
  keyOf,
  nameText,
  placesForAll,
  saysOf,
  valueText,
  type Numbers,
  type Said,
} from './text.ts';

/** One value of a field, as a filter of a question takes it. */
export type Picked = Exclude<MetricFilter, string> & { field: string; is: MetricValue[] };

/** How a row stands among the others, where somebody picked something in the table. */
export interface RowLook {
  /** It stands back. */
  aside?: boolean;
  /** How many opened rows it is in. */
  within?: number;
}

export interface DataTableProps {
  /** What the widget is called, for a screen reader. */
  name: string;
  asked: Asked;
  /** `cells.<column>`, `shade.rules`, `numbers.decimals` and `numbers.unit`. Whether there is a total is in the question. */
  settings?: Settings;
  /** What the sentence calls each column, where that is more than its metric: "Revenue, last year". */
  looks?: ColumnLook[];
  /**
   * The last day with data, by the name of each metric that adds up over the days. A period that goes on after it is
   * not over, so a limit says nothing about its number yet.
   */
  ends?: Record<string, MetricDay>;
  money?: string;
  /** The order of the question. */
  order?: Order | null;
  /** Another one is asked for, or `null` for the usual one. Without this the headers are only words. */
  onOrder?: (order: Order | null) => void;
  /** More rows are asked for than the question's limit gave. */
  onMore?: () => void;
  /** What stands before each row can then be pressed, as to filter the page by it. */
  onPick?: (picked: Picked, at: { row: number; column: number; add: boolean }) => void;
  /** What is picked here. The other rows stay, and stand back. */
  picked?: Picked[];
  /** Every number gets a color by its size among all of them, as in a heat table. */
  isHeat?: boolean;
  /** The same for each row, from a page that knows more: `clicks/` opens rows, and picks the rest of a top five. */
  rowLooks?: RowLook[];
}

const idOf = (column: MetricColumn) => ('field' in column ? column.field.name : column.metric.name);

interface Column {
  id: string;
  name: string;
  about: MetricColumn;
  isNumber: boolean;
  as: InCells;
  places: number;
  /** Of the numbers in it. */
  low: number;
  high: number;
  /** The letters of its longest number, so that every bar starts at the same place. */
  letters: number;
  /** Which way is good news. */
  good?: 'up' | 'down';
  text: (value: MetricValue) => string;
  /** A value that names a row. */
  nameOf: (value: MetricValue) => string;
  /** The rules that color its cells. The first that holds counts. */
  limits: Limit[];
}

interface Limit {
  isBelow: boolean;
  /** A number, or the place of the column that has it. */
  limit: number | { at: number };
  color: string;
  /** For who cannot see the color: "Below Target". */
  says: string;
  /** For a row whose number and limit are not about the same days: how many days the shorter one is without. */
  lacksIn?: LacksIn;
}

type LacksIn = (row: MetricValue[]) => Lacks | undefined;

const DAY = /^\d{4}-\d\d-\d\d$/;
/** The days that a row is about, where it says so. */
const daysOf = (row: MetricValue[]) =>
  row.flatMap((value) =>
    typeof value === 'string' && DAY.test(value)
      ? { from: value, to: value }
      : typeof value === 'object' && value && 'from' in value
        ? value
        : [],
  );

const NO_DAYS_KNOWN: Lacks = { days: 1, of: 1 };
const dayOf = (day: MetricDay) => Date.parse(day) / 86_400_000;

/** Tells how uneven the days of these columns are in a row, from what the engine notes about them. */
function lacksOf(
  answer: MetricAnswer,
  groups: number,
  about: Column[],
  ends: Record<string, MetricDay>,
): LacksIn | undefined {
  const own = new Set(about.map(({ id }) => id));
  const notes = answer.notes.filter(({ metric }) => own.has(metric));
  const until = [
    ...notes.flatMap(({ code, until }) => (code === 'uneven_end' && until ? until : [])),
    ...about.flatMap(({ id }) => ends[id] ?? []),
  ].sort()[0];
  const isLate = notes.some(({ code }) => code === 'uneven_start');
  if (!until && !isLate) return undefined;
  const periods = (row: MetricValue[]) => daysOf(row.slice(0, groups));
  const [most] = notes.flatMap(({ lacks }) => lacks ?? []).sort((a, b) => b.days - a.days);
  // By shop, each number is about all of the days.
  if (!answer.rows.some((row) => periods(row).length)) {
    if (!notes.some(({ code }) => code.startsWith('uneven'))) return undefined;
    const all = isLate || !most ? NO_DAYS_KNOWN : most;
    return () => all;
  }
  const at = about.map((column) => answer.columns.indexOf(column.about));
  const first = isLate
    ? answer.rows
        .filter((row) => at.every((i) => typeof row[i] === 'number'))
        .flatMap(periods)
        .map(({ from }) => from)
        .sort()[0]
    : undefined;
  // A year has days that not even the longer one counts, such as those after the targets so far.
  const last = until && most ? dayOf(until) + most.days : Infinity;
  return (row) => {
    for (const { from, to } of periods(row)) {
      if (first && from === first) return NO_DAYS_KNOWN;
      if (!until || to <= until) continue;
      const end = Math.min(dayOf(to), last);
      return { days: end - dayOf(until), of: end - dayOf(from) + 1 };
    }
    return undefined;
  };
}

/** Gives the columns their color rules, and says which of them cannot be used. */
function addLimits(
  answer: MetricAnswer,
  groups: number,
  columns: Column[],
  settings: Settings,
  ends: Record<string, MetricDay>,
): string[] {
  const not: string[] = [];
  const find = (name: string) => {
    const is = (one: string) => one.toLowerCase() === name.toLowerCase();
    const at = columns.findIndex((c) => c.isNumber && is(c.name));
    return at >= 0
      ? at
      : columns.findIndex((c) => c.isNumber && (is(c.id) || is(columnName(c.about))));
  };
  for (const line of rulesOf(settings)) {
    const rule = readRule(line);
    if (!rule) {
      not.push(`This color rule cannot be read: ${line}.`);
      continue;
    }
    const { column, how, limit, color } = rule;
    const own = column === undefined ? columns.filter((c) => c.isNumber) : [columns[find(column)]];
    const at = typeof limit === 'string' ? find(limit) : -1;
    if (typeof limit === 'string' && at < 0 && own[0]) {
      not.push(`${limit} is not in this table, so no cell is colored by it.`);
      continue;
    }
    // A column that is not here now can come back with another sentence.
    for (const c of own)
      if (c && c !== columns[at])
        c.limits.push({
          isBelow: how === 'below',
          limit: typeof limit === 'number' ? limit : { at },
          color: cssColor(color),
          lacksIn: lacksOf(answer, groups, at < 0 ? [c] : [c, columns[at]!], ends),
          says: `${how === 'below' ? 'Below' : 'Above'} ${typeof limit === 'number' ? c.text(limit) : columns[at]!.name}`,
        });
  }
  const held = answer.rows.filter((row) =>
    columns.some((c, i) => {
      const value = row[i] ?? null;
      return limitFor(c, value, row) && !colorFor(c, value, row);
    }),
  );
  if (held.length) {
    const [only] = held.length === 1 ? held[0]!.slice(0, groups).filter(isPeriod) : [];
    not.unshift(
      only !== undefined
        ? `${nameText(only)} is not complete, so it has no color.`
        : 'Some numbers have no color, since their dates differ.',
    );
  }
  return not;
}

const isPeriod = (value: MetricValue) => daysOf([value]).length > 0;

/** The rule that holds for a number as it is, whether or not its days are even. */
function limitFor({ limits }: Column, value: MetricValue, row: MetricValue[]): Limit | undefined {
  if (typeof value !== 'number') return undefined;
  return limits.find(({ isBelow, limit }) => {
    const than = typeof limit === 'number' ? limit : row[limit.at];
    // Nobody knows whether a number is under a target that is blank or an error.
    return typeof than === 'number' && (isBelow ? value < than : value > than);
  });
}

function colorFor(column: Column, value: MetricValue, row: MetricValue[]): Limit | undefined {
  const rule = limitFor(column, value, row);
  const lacks = rule?.lacksIn?.(row);
  if (!rule || !lacks) return rule;
  const than = typeof rule.limit === 'number' ? rule.limit : row[rule.limit.at];
  return holdsAnyway(value as number, than as number, rule.isBelow, lacks) ? rule : undefined;
}

function columnsOf(
  answer: MetricAnswer,
  settings: Settings,
  numbers: Numbers,
  looks: ColumnLook[],
  ends: Record<string, MetricDay>,
) {
  const not: string[] = [];
  const groups = answer.columns.filter((column) => 'field' in column).length;
  const columns = answer.columns.map((about, i): Column => {
    const all = [...answer.rows.map((row) => row[i] ?? null), answer.total?.[i - groups] ?? null];
    const values = all.filter((value) => typeof value === 'number');
    const [id, name] = [idOf(about), looks[i]?.label ?? columnName(about)];
    const format = looks[i]?.format ?? ('metric' in about ? about.metric.format : undefined);
    const inRows = answer.rows.map((row) => row[i]).filter((value) => typeof value === 'number');
    const places = placesForAll(values, format, inRows);
    const text = (value: MetricValue) => valueText(value, format, numbers, places);
    const isNumber = 'metric' in about;
    const cells = isNumber ? cellsOf(settings, [name, id]) : { as: 'number' as const };
    if ('not' in cells && cells.not) not.push(`This version cannot show ${cells.not} in ${name}.`);
    let [low, high, letters] = [Infinity, -Infinity, 0];
    for (const value of inRows) {
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
    for (const value of values) letters = Math.max(letters, text(value).length);
    return {
      id,
      name,
      about,
      isNumber,
      as: cells.as,
      places,
      low,
      high,
      letters,
      good: looks[i]?.good ?? ('metric' in about ? about.metric.good : undefined),
      text,
      nameOf: (value) => nameText(value, format, { money: numbers.money }),
      limits: [],
    };
  });
  not.push(...addLimits(answer, groups, columns, settings, ends));
  return { columns, not };
}

export function DataTable(props: DataTableProps) {
  return (
    <Answered asked={props.asked} className="db-table">
      {(answer) => <Shown {...props} answer={answer} />}
    </Answered>
  );
}

/** One scale for all columns of numbers, so that a cell can be compared with any other. */
function asHeat(columns: Column[]): Column[] {
  const numbers = columns.filter(({ isNumber }) => isNumber);
  const low = Math.min(...numbers.map((one) => one.low));
  const high = Math.max(...numbers.map((one) => one.high));
  return columns.map((one) => (one.isNumber ? { ...one, as: 'color', low, high } : one));
}

/** A name of more letters can be cut, so the pointer shows all of it. */
const LONG = 12;
const NONE: Settings = {};
const NO_LOOKS: ColumnLook[] = [];
const NO_ENDS: Record<string, MetricDay> = {};

/** A press on the bar that scrolls belongs to it, and not to the board, which would drag the widget. */
const keepBar = (e: PointerEvent<HTMLElement>) => {
  const { clientWidth, clientHeight } = e.currentTarget;
  const box = e.currentTarget.getBoundingClientRect();
  if (e.clientX - box.left > clientWidth || e.clientY - box.top > clientHeight) e.stopPropagation();
};

/** The part of a table that scrolls. Its right edge fades while there are more columns behind it. */
export function Scrolls({
  name,
  tabIndex,
  children,
}: {
  name: string;
  tabIndex?: number;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const look = () => {
    const el = box.current;
    if (el) setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
  };
  useEffect(() => {
    const sized = new ResizeObserver(look);
    sized.observe(box.current!);
    sized.observe(box.current!.firstElementChild!);
    return () => sized.disconnect();
  }, []);
  return (
    <div className="db-wide" data-more={more || undefined}>
      <div
        ref={box}
        className="db-rows"
        role="region"
        aria-label={name}
        tabIndex={tabIndex}
        onPointerDown={keepBar}
        onScroll={look}
      >
        {children}
      </div>
    </div>
  );
}

function Shown({
  name,
  answer,
  settings = NONE,
  looks = NO_LOOKS,
  ends = NO_ENDS,
  money,
  order,
  onOrder,
  onMore,
  onPick,
  picked = [],
  rowLooks,
  isHeat,
}: DataTableProps & { answer: MetricAnswer }) {
  const { columns, not } = useMemo(() => {
    const own = columnsOf(answer, settings, { ...numbersOf(settings), money }, looks, ends);
    return isHeat ? { ...own, columns: asHeat(own.columns) } : own;
  }, [answer, settings, money, looks, ends, isHeat]);
  if (!answer.rows.length) return <Says>Nothing here.</Says>;
  const isGroup = (column: Column) => 'field' in column.about;
  // The total has no values for the groups.
  const groups = columns.filter(isGroup).length;
  const chosen = picked.map(({ field, is }) => ({
    at: columns.findIndex((c) => c.id === field),
    keys: new Set(is.map(keyOf)),
  }));
  const isAside = (row: MetricValue[], r: number) =>
    rowLooks
      ? rowLooks[r]?.aside
      : chosen.some(({ at, keys }) => at >= 0 && !keys.has(keyOf(row[at] ?? null)));
  const more = answer.more;
  const says = [...new Set(not), ...saysOf(answer.notes)];

  return (
    <>
      {/* Its buttons have the keys where it has any, and scroll it too. */}
      <Scrolls name={name} tabIndex={onOrder || onPick ? undefined : 0}>
        <table>
          <thead>
            <tr>
              {columns.map((c) => (
                <Header key={c.id} column={c} order={order} onOrder={onOrder} />
              ))}
            </tr>
          </thead>
          <tbody>
            {answer.rows.map((row, r) => (
              <tr
                key={groups ? row.slice(0, groups).map(keyOf).join() : r}
                data-row={r}
                data-within={rowLooks?.[r]?.within || undefined}
                data-aside={isAside(row, r) || undefined}
              >
                {columns.map((c, i) =>
                  isGroup(c) ? (
                    <th key={c.id} scope="row">
                      <Name
                        value={row[i] ?? null}
                        column={c}
                        takesRest={!!rowLooks}
                        onPick={onPick && ((one, add) => onPick(one, { row: r, column: i, add }))}
                      />
                    </th>
                  ) : (
                    <td key={c.id}>
                      <Cell
                        value={row[i] ?? null}
                        column={c}
                        by={colorFor(c, row[i] ?? null, row)}
                      />
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
          {answer.total && (
            <tfoot>
              <tr>
                {groups > 0 && (
                  <th scope="row" colSpan={groups}>
                    {/* The rows that stand back are in it too. */}
                    {chosen.length || rowLooks?.some((one) => one.aside) ? 'Total of all' : 'Total'}
                  </th>
                )}
                {columns.slice(groups).map((c, i) => (
                  <td key={c.id}>
                    <Cell value={answer.total![i] ?? null} column={c} isPlain />
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </Scrolls>
      <Under says={says} more={more} onMore={onMore} />
    </>
  );
}

/** What stands under a table or a chart: how much more there is, and what a reader should know. */
export function Under({
  says,
  more = 0,
  onMore,
}: {
  says: Said[];
  more?: number;
  onMore?: () => void;
}) {
  if (!more && !says.length) return null;
  const all = says.flatMap((one) => (typeof one === 'string' ? one : one.all));
  const [plain, short] = [
    says.filter((one) => typeof one === 'string'),
    says.flatMap((one) => (typeof one === 'string' ? [] : one)),
  ];
  return (
    <div className="db-under">
      {more > 0 && (
        <p>
          {more.toLocaleString('en-US')} more
          {onMore && (
            <Button variant="ghost" size="sm" onClick={onMore}>
              Show
            </Button>
          )}
        </p>
      )}
      {says.length > 0 && (
        // One line, so that the rest keeps the room. All of it is in the tooltip.
        <Tooltip
          content={all.map((note) => (
            <span key={note} className="db-aside">
              {note}
            </span>
          ))}
        >
          <p className="db-note" tabIndex={0}>
            {[...plain, ...short.map((one) => one.short)].join(' ')}
            {short.length > 0 && (
              <span className="dc-sr-only">. {short.flatMap((one) => one.all).join(' ')}</span>
            )}
          </p>
        </Tooltip>
      )}
    </div>
  );
}

function Header({
  column: { id, name, isNumber },
  order,
  onOrder,
}: {
  column: Column;
  order?: Order | null;
  onOrder?: (order: Order | null) => void;
}) {
  const by = order?.by === id ? order : null;
  const Arrow = by?.down ? ArrowDown : ArrowUp;
  return (
    <th
      scope="col"
      data-number={isNumber || undefined}
      aria-sort={by ? (by.down ? 'descending' : 'ascending') : undefined}
    >
      {onOrder ? (
        <button type="button" onClick={() => onOrder(nextOrder(id, isNumber, order))}>
          <span>{name}</span>
          {/* There also when it is not to be seen, so that no column changes its width. */}
          <Arrow size={12} aria-hidden="true" data-on={!!by || undefined} />
        </button>
      ) : (
        name
      )}
    </th>
  );
}

function Name({
  value,
  column: { about, nameOf },
  takesRest,
  onPick,
}: {
  value: MetricValue;
  column: Column;
  takesRest: boolean;
  onPick?: (picked: Picked, add: boolean) => void;
}) {
  const text = nameOf(value);
  const short = <span className="db-name">{text === BLANK ? <i>{text}</i> : text}</span>;
  const words = text.length > LONG ? <Tooltip content={text}>{short}</Tooltip> : short;
  // The rest of a top five is no value of the field, so a filter of one field cannot take it.
  const isNone =
    isError(value) ||
    (!takesRest && typeof value === 'object' && value !== null && 'rest' in value);
  if (!onPick || isNone || !('field' in about)) return words;
  const { name: field, each } = about.field;
  return (
    <button
      type="button"
      onClick={(e) => onPick({ field, ...(each && { each }), is: [value] }, e.ctrlKey || e.metaKey)}
    >
      {words}
    </button>
  );
}

function Cell({
  value,
  column,
  by,
  isPlain,
}: {
  value: MetricValue;
  column: Column;
  /** The rule that colors it. */
  by?: Limit;
  isPlain?: boolean;
}) {
  if (isError(value)) return <Failed error={value.error} />;
  if (value === null) return <span className="dc-sr-only">{BLANK}</span>;
  if (by)
    return (
      <span className="db-limit" style={{ '--limit': by.color } as CSSProperties}>
        <Cell value={value} column={{ ...column, as: column.as === 'bar' ? 'bar' : 'number' }} />
        <span className="dc-sr-only">, {by.says}</span>
      </span>
    );
  const text = column.text(value);
  if (isPlain || typeof value !== 'number' || column.as === 'number') return text;
  const { low, high, letters } = column;
  if (column.as === 'color') {
    // Where some are below zero, the color goes both ways from there. A fall would be the palest cell otherwise.
    const most = Math.max(high, -low);
    const part = low < 0 ? Math.abs(value) / most : high > low ? (value - low) / (high - low) : 1;
    const isBad = column.good && value !== 0 && (column.good === 'down') === value > 0;
    return (
      <span
        className="db-shade"
        data-side={
          low < 0 ? (isBad ? 'bad' : value < 0 && !column.good ? 'below' : undefined) : undefined
        }
        style={{ '--part': part } as CSSProperties}
      >
        {text}
      </span>
    );
  }
  // From zero, to the left for what is below it.
  const [from, to] = [Math.min(low, 0), Math.max(high, 0)];
  const all = to - from || 1;
  const style = {
    '--letters': letters,
    '--from': (Math.min(value, 0) - from) / all,
    '--long': Math.abs(value) / all,
  } as CSSProperties;
  return (
    <span className="db-bar" style={style}>
      <span aria-hidden="true" data-below={value < 0 || undefined} />
      <span>{text}</span>
    </span>
  );
}
