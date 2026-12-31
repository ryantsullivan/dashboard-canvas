// The numbers of a widget as the page draws them, and what somebody picks in them. `numbers.ts` works them out.
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Button, Tooltip, type Command } from '@canvas/design';
import { ArrowLeft, Unlink } from '@canvas/design/icons';
import {
  BigNumber,
  Chart,
  DataTable,
  DateFilter,
  Filter,
  Filtered,
  InputControl,
  SearchFilter,
  Slider,
  Trend,
  nameText,
} from '@dashboard-canvas/widgets';
import { inWords, type Drawn, type Numbers, type WordNumber } from './numbers';
import { PartsContext } from './ChartParts';

export const NumbersContext = createContext<Numbers | null>(null);

const NONE: Drawn = { is: 'nothing' };
const never = () => () => {};

/** What a widget shows now. Only that widget is drawn again when it changes. */
export function useDrawn(id: string): Drawn {
  const numbers = useContext(NumbersContext);
  return useSyncExternalStore(
    numbers ? (listener) => numbers.subscribeTo(id, listener) : never,
    () => numbers?.get(id) ?? NONE,
  );
}

/** The number, the table or the filter of a widget. */
export function Content({ id, name, drawn }: { id: string; name: string; drawn: Drawn }) {
  const numbers = useContext(NumbersContext)!;
  const money = numbers.getMoney();
  switch (drawn.is) {
    case 'number': {
      const { asked, against, moved, look, settings, trend } = drawn;
      return (
        <>
          <BigNumber {...{ asked, against, moved, look, settings, money }} />
          {trend && <Trend charts={numbers.getCharts()!} values={trend} />}
        </>
      );
    }
    case 'input': {
      const { input, as, value, from, aims } = drawn;
      return (
        <InputControl
          {...{ input, as, value, from, aims, money }}
          onMove={(to) => numbers.move(input.name, to)}
          onReach={(aim, goal) => numbers.reach(input.name, aim, goal)}
        />
      );
    }
    case 'table':
    case 'cross':
      return <Table id={id} name={name} drawn={drawn} />;
    case 'chart':
      return <Charted id={id} name={name} drawn={drawn} />;
    case 'filter':
      switch (drawn.as) {
        case 'date range':
          return (
            <DateFilter
              {...drawn}
              name={drawn.name === 'Date' ? 'Dates' : drawn.name}
              onPick={(pick) => numbers.hold(id, { is: 'dates', pick })}
            />
          );
        case 'slider':
          return <Slider {...drawn} onPick={(span) => numbers.hold(id, { is: 'span', span })} />;
        case 'search box':
          return (
            <SearchFilter
              {...drawn}
              onType={(typed) => numbers.hold(id, { is: 'letters', typed })}
            />
          );
        default:
          return (
            <Filter {...drawn} onPick={(values) => numbers.hold(id, { is: 'values', values })} />
          );
      }
    default:
      return null;
  }
}

type Opened = Extract<Drawn, { is: 'table' | 'cross' | 'chart' }>['path'];

/** What was opened to come to this, each to be closed again. */
function Path({ id, path }: { id: string; path: Opened }) {
  const numbers = useContext(NumbersContext)!;
  if (!path.length) return null;
  return (
    <div className="db-path">
      {path.map(({ part, text }) => (
        <Button
          key={text}
          variant="ghost"
          size="sm"
          aria-label={`Close ${text}`}
          onClick={() => numbers.close(id, part)}
        >
          <ArrowLeft size={14} aria-hidden="true" />
          {nameText(part.value)}
        </Button>
      ))}
    </div>
  );
}

function Charted({
  id,
  name,
  drawn: { asked, charted, scale, picked, path },
}: {
  id: string;
  name: string;
  drawn: Extract<Drawn, { is: 'chart' }>;
}) {
  const numbers = useContext(NumbersContext)!;
  const parts = useContext(PartsContext);
  return (
    <div className="db-fill">
      <Path id={id} path={path} />
      <Chart
        {...{ name, asked, charted, scale }}
        charts={numbers.getCharts()!}
        isPicked={(category) => picked.has(category)}
        pickHint={(category) => numbers.pickHint(id, category)}
        onPick={(category, add) => numbers.pickCategory(id, category, add)}
        {...(parts && {
          hasParts: () => parts.has(id),
          onPart: (pointed) => parts.on(id, pointed),
        })}
      />
    </div>
  );
}

function Table({
  id,
  name,
  drawn,
}: {
  id: string;
  name: string;
  drawn: Extract<Drawn, { is: 'table' | 'cross' }>;
}) {
  const numbers = useContext(NumbersContext)!;
  const box = useRef<HTMLDivElement>(null);
  const { asked, looks, settings, rowLooks, path } = drawn;
  // A row that opens is gone, and the keys go on in what it opened into.
  const pressed = useRef<number | null>(null);
  useEffect(() => {
    const row = pressed.current;
    pressed.current = null;
    if (row === null || document.activeElement !== document.body) return;
    const rows = box.current?.querySelectorAll<HTMLElement>('tbody th > button');
    (rows?.[row] ?? rows?.[0])?.focus({ preventScroll: true });
  }, [drawn]);
  return (
    <div ref={box} className="db-fill">
      <Path id={id} path={path} />
      <DataTable
        name={name}
        {...{ asked, looks, settings, rowLooks }}
        {...(drawn.is === 'cross'
          ? { isHeat: drawn.isHeat }
          : {
              ends: drawn.ends,
              order: drawn.order,
              onOrder: (next) => numbers.sort(id, next),
              onMore: () => numbers.more(id),
            })}
        money={numbers.getMoney()}
        onPick={(_, at) => {
          pressed.current = at.row;
          if (drawn.is === 'cross') numbers.pickCategory(id, at.row, at.add);
          else numbers.pick(id, at);
        }}
      />
    </div>
  );
}

/** The small mark of a widget that does not follow something that is picked. */
export function Loose({ drawn }: { drawn: Drawn }) {
  if (!('loose' in drawn) || !drawn.loose.length) return null;
  const words = `Does not follow ${drawn.loose.join(' and ')}.`;
  return (
    <Tooltip content={words}>
      <span className="db-loose" role="img" aria-label={words}>
        <Unlink size={14} aria-hidden="true" />
      </span>
    </Tooltip>
  );
}

/** An answer in words. Where a number of it has no rows, half a sentence would say something wrong. */
export function Told({
  words,
  numbers,
  compares,
}: {
  words: string;
  numbers: Map<string, WordNumber>;
  /** It is about what stands below it, where the lowest of one is no news. */
  compares?: boolean;
}) {
  const isEmpty = inWords(words).some((inner) => {
    const number = numbers.get(inner);
    return number && ('isBlank' in number || (compares && 'isAlone' in number));
  });
  if (isEmpty) return <span className="db-quiet">Nothing to say for what is picked.</span>;
  return <WithNumbers words={words} numbers={numbers} />;
}

/** Words with the numbers that stand in braces. */
export function WithNumbers({
  words,
  numbers,
}: {
  words: string;
  numbers: Map<string, WordNumber>;
}) {
  return words.split(/(\{[^{}]+\})/g).map((part, i) => {
    const number = i % 2 ? numbers.get(part.slice(1, -1)) : undefined;
    if (!number)
      return i % 2 ? (
        <span key={i} className="db-quiet">
          …
        </span>
      ) : (
        part
      );
    if ('problem' in number)
      return (
        <Tooltip key={i} content={number.problem}>
          <span className="db-failed">
            Error<span className="dc-sr-only">. {number.problem}</span>
          </span>
        </Tooltip>
      );
    const { text, full, isPlain } = number;
    if (isPlain) return text;
    const shown = <strong className="db-in-words">{text}</strong>;
    return full && full !== text ? (
      <Tooltip key={i} content={full}>
        {shown}
      </Tooltip>
    ) : (
      <strong key={i} className="db-in-words">
        {text}
      </strong>
    );
  });
}

/**
 * What the page is filtered by. Its room is there as soon as something can be picked: if it came with the first pick, the
 * page would move under the pointer, and a second press would be on something else.
 */
export function Bar({
  before,
  after,
  save,
}: {
  /** What a page about one thing says of itself. */
  before?: ReactNode;
  after?: ReactNode;
  /** Keeps where the inputs are now. */
  save?: Command;
}) {
  const numbers = useContext(NumbersContext)!;
  const filters = useSyncExternalStore(numbers.subscribe, numbers.getBar);
  const has = useSyncExternalStore(numbers.subscribe, () => numbers.canPick);
  const needs = useSyncExternalStore(numbers.subscribe, () => numbers.needsData);
  const standing = useSyncExternalStore(numbers.subscribe, numbers.getStanding);
  const waiting = useSyncExternalStore(numbers.subscribe, numbers.getWaiting);
  // Escape goes one step back from the value that was pressed. Anywhere else it is the board's.
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !numbers.canGoBack) return;
      const at = document.activeElement;
      if (at !== document.body && !at?.closest('.db-rows tbody, .db-path, .dc-chart-picture'))
        return;
      e.preventDefault();
      e.stopPropagation();
      numbers.back();
    };
    addEventListener('keydown', keys, true);
    return () => removeEventListener('keydown', keys, true);
  }, [numbers]);
  if (standing.is !== 'ready' && needs)
    return (
      <div className="db-top">
        {standing.is === 'none' ? (
          <p className="db-quiet" role="status">
            {standing.says}
          </p>
        ) : (
          <p className="db-quiet db-loading" role="status">
            Loading the data
          </p>
        )}
      </div>
    );
  const why = waiting && (
    <p className="db-quiet" role="status">
      {waiting}
    </p>
  );
  if (!has && !filters.length && !before && !after)
    return why ? <div className="db-top">{why}</div> : null;
  return (
    <div className="db-top">
      {why}
      {before}
      <Filtered
        filters={filters}
        onClear={(id) => numbers.let(id)}
        onClearAll={() => numbers.letAll()}
      >
        {save && (
          <Button variant="ghost" size="sm" onClick={save.run}>
            {save.icon}
            {save.title}
          </Button>
        )}
      </Filtered>
      {after}
    </div>
  );
}
