// The dashboard in a saved file: its pages, with the same widgets, filters and clicks as in the canvas. A reader
// can move and resize the widgets where the file allows it, and save a copy. The rows behind a number are there only where somebody put them in.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  ContextMenu,
  IconButton,
  SidePanel,
  useCommandKeys,
  type Command,
} from '@canvas/design';
import { Maximize, Redo2, Table, Undo2 } from '@canvas/design/icons';
import type { MetricRows } from '@canvas/design/metrics';
import {
  Board,
  NARROW,
  readingOrder,
  reflow,
  useBoard,
  type Boarding,
} from '@dashboard-canvas/board';
import { Rows, categoryAt, dayText } from '@dashboard-canvas/widgets';
import { Bar, NumbersContext } from '../src/Content';
import { Large, WithLarge, opensLarge } from '../src/Large';
import { placeStyle } from '../src/OnPage';
import { WidgetContent } from '../src/Widget';
import type { Numbers, Opens } from '../src/numbers';
import { About, OpenPicked, opensMenu } from '../src/OnePage';
import type { Shown } from '../src/widgets';
import { useArrangement } from './arrangement';
import type { Content, Reader } from './content';
import { copyOf, nameOfCopy } from './copies';
import { SaveCopy } from './SaveCopy';

/** The day of whoever reads it: 2026-12-30. */
const localDay = (at: Date): string =>
  [at.getFullYear(), at.getMonth() + 1, at.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');

/**
 * The page in the address, and the widget that is large on it, so that a reload and the way back keep them. With each
 * goes how many pages were opened from one another, since Back in the browser leaves the last of those.
 */
function useAddress(numbers: Numbers): {
  at: string[];
  go: (to: string, isLarge?: boolean) => void;
} {
  const [at, setAt] = useState(() => location.hash.slice(1));
  useEffect(() => {
    const changed = () => {
      const steps = (history.state as { steps?: number } | null)?.steps ?? 0;
      while (numbers.stepsIn > steps) numbers.goBack();
      setAt(location.hash.slice(1));
    };
    addEventListener('popstate', changed);
    return () => removeEventListener('popstate', changed);
  }, [numbers]);
  const go = (to: string, isLarge = false) => {
    history.pushState({ steps: numbers.stepsIn, isLarge }, '', `#${to}`);
    setAt(to);
  };
  return { at: at.split('/'), go };
}

interface Pressed {
  widget: string;
  row: number | null;
  metric: number;
}

/** The number under a right-click, or that has the keys: which widget, which row and which of its metrics. */
function pressedAt(target: Element): Pressed | null {
  const widget = target.closest<HTMLElement>('[data-widget]')?.dataset.widget;
  if (!widget) return null;
  const cell = target.closest('td, th');
  const row = cell?.closest<HTMLElement>('tr[data-row]');
  const before = row?.querySelectorAll('th').length ?? 0;
  return {
    widget,
    row: row ? Number(row.dataset.row) : categoryAt(target),
    metric: cell instanceof HTMLTableCellElement ? Math.max(0, cell.cellIndex - before) : 0,
  };
}

/** What a reader does with the widgets. The board has more, such as deleting, which is for the canvas. */
const ALLOWED = /^(undo|redo|select-all|tidy|front|back|align-\w+|spread-\w+|swap-\w+)$/;

/** The board with only that. Its menus leave out what is not enabled. */
function forReaders(board: Boarding<Shown>): Boarding<Shown> {
  return {
    ...board,
    commands: board.commands.filter(({ id }) => ALLOWED.test(id)),
    command: (id) => {
      const command = board.command(id);
      return ALLOWED.test(id) ? command : { ...command, enabled: false };
    },
  };
}

const draw = (widget: Shown) => <WidgetContent widget={widget} />;

const Day = ({ at }: { at: number }) => (
  <time dateTime={new Date(at).toISOString()}>{dayText(localDay(new Date(at)))}</time>
);

function download(file: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export function FileView({
  content,
  numbers,
  html,
}: {
  content: Content;
  numbers: Numbers;
  /** The text of the file, for a copy of it. */
  html: string;
}) {
  const { title, pages, at, rows: withRows, rearrange } = content;
  const {
    at: [address, wanted],
    go,
  } = useAddress(numbers);
  const page = pages.find(({ id }) => id === address) ?? pages[0];
  const arrangement = useArrangement(content);
  const board = forReaders(useBoard(arrangement.on(page?.id ?? '')));
  const { widgets } = board;
  const inOrder = useMemo(() => readingOrder(widgets), [widgets]);
  const [arranging, setArranging] = useState(false);
  useCommandKeys(arranging ? board.commands : []);
  useLayoutEffect(
    () => numbers.show(page?.id ?? '', widgets, page?.about),
    [numbers, page, widgets],
  );

  // In a narrow window the widgets are laid out anew, as in the canvas.
  const view = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  useLayoutEffect(() => {
    const element = view.current;
    if (!element) return;
    const measured = new ResizeObserver(() => setWidth(element.clientWidth));
    measured.observe(element);
    setWidth(element.clientWidth);
    return () => measured.disconnect();
  }, [arranging]);
  const places = useMemo(() => (width <= NARROW ? reflow(widgets, width) : null), [widgets, width]);
  const placeOf = (id: string) =>
    places?.get(id) ?? widgets.find((widget) => widget.id === id)!.place;
  const height = Math.max(0, ...widgets.map(({ id }) => placeOf(id).y + placeOf(id).h));

  // One widget as large as the page.
  const found = arranging ? undefined : widgets.find(({ id }) => id === wanted);
  const large = found && opensLarge(found) ? found : undefined;
  const openLarge = (id: string) => go(`${page!.id}/${id}`, true);
  const backToPage = () => {
    // Back in the browser does the same. A file that was opened here has nothing to go back to.
    if ((history.state as { isLarge?: boolean } | null)?.isLarge) history.back();
    else go(page!.id);
  };
  const was = useRef(large?.id);
  useEffect(() => {
    const left = was.current;
    was.current = large?.id;
    if (left && !large)
      view.current
        ?.querySelector<HTMLElement>(`[data-widget="${CSS.escape(left)}"] .db-enlarge`)
        ?.focus({ preventScroll: true });
  }, [large]);

  // Pages about one thing.
  const [opens, setOpens] = useState<Opens[]>([]);
  const focus = useRef<string | null>(null);
  const openOne = (one: Opens, from?: Pressed) => {
    const { about } = pages.find(({ id }) => id === one.page)!;
    const came = { page: page!.id, ...(from && { widget: from.widget }) };
    numbers.openPage(one, about!, came, from?.row ?? null);
    go(one.page);
  };
  const goBack = () => {
    focus.current = numbers.cameFrom?.widget ?? null;
    // The browser's own Back does the same.
    history.back();
  };
  useEffect(() => {
    const widget = focus.current;
    if (widget === null || numbers.stepsIn) return;
    focus.current = null;
    view.current
      ?.querySelector<HTMLElement>(`[data-widget="${CSS.escape(widget)}"] .db-enlarge`)
      ?.focus({ preventScroll: true });
  }, [numbers, page]);

  // The rows behind a number.
  const pressed = useRef<Pressed | null>(null);
  const [mayShow, setMayShow] = useState(false);
  const [shown, setShown] = useState<{ about: string; found: MetricRows | string } | null>(null);
  const [of, setOf] = useState(page);
  if (of !== page) {
    setOf(page);
    setShown(null);
  }
  const hasRows = useCallback(
    (widget: string) => numbers.tablesOf(widget).some((table) => withRows.includes(table)),
    [numbers, withRows],
  );
  const showRows: Command = {
    ...{ id: 'rows', title: 'Show rows', group: 'View', keys: '', icon: <Table size={16} /> },
    enabled: mayShow,
    run: () => {
      const { widget, row, metric } = pressed.current!;
      setShown({
        about: numbers.nameOfNumber(widget, row, metric) ?? 'Rows',
        found: numbers.behind(widget, row, metric),
      });
    },
  };

  // A copy.
  const [asking, setAsking] = useState(false);
  const [reader, setReader] = useState<Pick<Reader, 'name' | 'at'> | undefined>(content.reader);
  const save = async (name: string, note: string) => {
    const places = arrangement.moved;
    const own: Reader = { name, note, at: Date.now(), places };
    download(await copyOf(html, { ...content, reader: own }), nameOfCopy(location.pathname));
    arrangement.keep(places);
    setReader(own);
  };
  const [undo, redo] = [board.command('undo'), board.command('redo')];
  return (
    <NumbersContext value={numbers}>
      <div className="dc-shell db-file">
        <header className="db-file-head">
          <h1>{title}</h1>
          {pages.length > 1 && (
            <nav aria-label="Pages">
              {pages.map(({ id, title }) => (
                <a
                  key={id}
                  href={`#${id}`}
                  aria-current={id === page?.id ? 'page' : undefined}
                  onClick={() => id !== page?.id && numbers.leaveFor(id)}
                >
                  {title}
                </a>
              ))}
            </nav>
          )}
          <p role="status">
            {arranging && board.narrow ? (
              'Make the window wider to move something'
            ) : arrangement.isLoose ? (
              'Not saved in a copy yet'
            ) : arrangement.isMoved && reader ? (
              <>
                Changed{reader.name && ` by ${reader.name}`} <Day at={reader.at} />, saved{' '}
                <Day at={at} />
              </>
            ) : (
              <>
                Saved <Day at={at} />
              </>
            )}
          </p>
          {rearrange && (arranging || width > NARROW) && (
            <div className="db-file-acts">
              {arranging && (
                <>
                  <IconButton label="Undo" size="sm" disabled={!undo.enabled} onClick={undo.run}>
                    <Undo2 size={16} aria-hidden="true" />
                  </IconButton>
                  <IconButton label="Redo" size="sm" disabled={!redo.enabled} onClick={redo.run}>
                    <Redo2 size={16} aria-hidden="true" />
                  </IconButton>
                  <Button size="sm" disabled={!arrangement.isMoved} onClick={arrangement.putBack}>
                    Put back
                  </Button>
                </>
              )}
              {!arranging && arrangement.isMoved && (
                <Button size="sm" onClick={() => setAsking(true)}>
                  Save a copy
                </Button>
              )}
              <Button
                size="sm"
                onClick={() => {
                  board.select([]);
                  setShown(null);
                  if (large) go(page!.id);
                  setArranging(!arranging);
                }}
              >
                {arranging ? 'Done' : 'Rearrange'}
              </Button>
            </div>
          )}
        </header>
        <div className="dc-body">
          <ContextMenu
            label={page?.title ?? title}
            groups={[
              opensMenu(opens, (one) => openOne(one, pressed.current!)),
              withRows.length ? [showRows] : [],
            ]}
            disabled={arranging || !(withRows.length || pages.some(({ about }) => about))}
            onOpen={({ target }) => {
              pressed.current = pressedAt(target);
              setOpens(pressed.current ? numbers.opensFrom(pages, pressed.current) : []);
              setMayShow(!!pressed.current && hasRows(pressed.current.widget));
            }}
          >
            <main id="dc-page" tabIndex={-1} className="db-main">
              <Bar
                before={<About numbers={numbers} isCovered={!!large} onBack={goBack} />}
                after={
                  arranging ? null : (
                    <OpenPicked numbers={numbers} pages={pages} onOpen={(one) => openOne(one)} />
                  )
                }
              />
              {arranging ? (
                <Board key={page?.id} board={board} label={page?.title ?? title}>
                  {draw}
                </Board>
              ) : (
                <WithLarge
                  large={
                    large && (
                      <Large
                        widget={large}
                        widgets={inOrder}
                        numbers={numbers}
                        mayShowRows={hasRows(large.id)}
                        onBack={backToPage}
                      />
                    )
                  }
                >
                  <div ref={view} className="db-file-view">
                    <div className="db-file-page" style={{ height: `${height * 16 + 12}px` }}>
                      {widgets.map((widget) => (
                        <div
                          key={widget.id}
                          className="db-placed db-file-widget"
                          data-widget={widget.id}
                          data-free={widget.place.free || undefined}
                          role="group"
                          aria-label={widget.name}
                          style={{
                            ...placeStyle(placeOf(widget.id)),
                            zIndex: widget.place.free ? 1 + (widget.place.layer ?? 0) : undefined,
                          }}
                          onDoubleClick={({ target }) => {
                            if (
                              opensLarge(widget) &&
                              !(target as Element).closest('button, a, input')
                            )
                              openLarge(widget.id);
                          }}
                        >
                          <WidgetContent widget={widget} />
                          {opensLarge(widget) && (
                            <IconButton
                              className="db-enlarge"
                              label="Open large"
                              size="sm"
                              onClick={() => openLarge(widget.id)}
                            >
                              <Maximize size={14} aria-hidden="true" />
                            </IconButton>
                          )}
                        </div>
                      ))}
                      {!widgets.length && <p className="db-quiet">Nothing is on this page.</p>}
                    </div>
                  </div>
                </WithLarge>
              )}
            </main>
          </ContextMenu>
          <SidePanel
            id="db-rows"
            className="db-side"
            mode="panel"
            title={shown?.about ?? 'Rows'}
            open={!!shown}
            onClose={() => setShown(null)}
          >
            {shown &&
              (typeof shown.found === 'string' ? (
                <p className="db-quiet">{shown.found}</p>
              ) : (
                <Rows name="Rows" rows={shown.found} />
              ))}
          </SidePanel>
        </div>
        {asking && (
          <SaveCopy name={reader?.name ?? ''} onSave={save} onClose={() => setAsking(false)} />
        )}
      </div>
    </NumbersContext>
  );
}
