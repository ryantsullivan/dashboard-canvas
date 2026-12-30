// An open dashboard that can be arranged: the frame, with the board of the open page in it. The board has the
// menu of its widgets, and the frame has everything around them.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ContextMenu,
  NO_CLIPBOARD,
  ToolbarButton,
  fromClipboard,
  packed,
  toClipboard,
  unpacked,
  useClipboardKeys,
  type Command,
  type MenuEntry,
} from '@canvas/design';
import {
  CalendarDays,
  ChartColumn,
  ClipboardPaste,
  Copy,
  Hash,
  Heading,
  Link,
  Maximize,
  PaintBucket,
  PencilLine,
  Plus,
  Scissors,
  SlidersHorizontal,
  Table,
  Type,
} from '@canvas/design/icons';
import type { MetricRows } from '@canvas/design/metrics';
import type { Sentence, SentenceNames } from '@dashboard-canvas/dash-page';
import { Rows, categoryAt } from '@dashboard-canvas/widgets';
import { Colors } from './Colors';
import { PartsContext, useChartParts } from './ChartParts';
import { BOARD_KEYS, Board, COLUMNS, ROW, readingOrder, useBoard } from '@dashboard-canvas/board';
import { CLIPBOARD, forClipboard, fromCopy, placesFor, wordsFor, type Spot } from './adding';
import { Frame, useOpenPage, type Format, type Inside, type Selected } from './Frame';
import { newId, type LiveDashboard } from './live';
import type { Numbers, Opens } from './numbers';
import { Bar, NumbersContext } from './Content';
import { useMetrics } from './Metrics';
import { Large, WithLarge, opensLarge } from './Large';
import { About, OpenPicked, opensMenu } from './OnePage';
import { OnPage, suggestsOn } from './OnPage';
import { SentenceBar } from './SentenceBar';
import { useBrowserBack } from './useBrowserBack';
import { newRun, useWriting } from './useWriting';
import { WidgetContent } from './Widget';
import { withSentence, type Shown } from './widgets';
import { WritingContext, type Field } from './Words';
import { asTried } from './trying';
import { movesIn } from './review';

/** The same function every time, so that a move draws no widget again. */
const draw = (widget: Shown) => <WidgetContent widget={widget} />;

const elementOf = (id: string) =>
  document.querySelector<HTMLElement>(`.db-board > [data-widget="${CSS.escape(id)}"]`);

/** What can be put in by hand without any data. Charts come with the job that draws them. */
const KINDS = [
  { id: 'words', title: 'Words', Icon: Type, field: 'words', size: { w: 24, h: 6 } },
  { id: 'heading', title: 'Heading', Icon: Heading, field: 'title', size: { w: COLUMNS, h: 4 } },
] as const;

type Size = { w: number; h: number };
interface Kind {
  id: string;
  title: string;
  icon: Command['icon'];
  keywords: string[];
  size: Size;
  type: 'data' | 'filter';
  /** Made only when it is asked for: finding a good field takes a look at the data. */
  sentence: () => Sentence;
}

/** What shows numbers, each with a first sentence that the toolbar then changes. */
function kindsOf({ metrics, fields }: SentenceNames, firstField: () => string): Kind[] {
  const metric = metrics.find(({ input }) => !input);
  if (!metric) return [];
  const hasNames = fields.some((one) => one.kind === 'text' && !one.field.startsWith('Calendar['));
  const hasTime = fields.some(({ field }) => field === 'Calendar[Month]');
  const show = { metrics: [{ metric: metric.name }], by: [] };
  const kind = (
    id: string,
    title: string,
    icon: Command['icon'],
    size: Size,
    type: Kind['type'],
    sentence: () => Sentence,
    keywords: string[],
  ): Kind => ({
    ...{ id, title, icon, size, type, sentence, keywords },
  });
  return [
    kind(
      'number',
      'Number',
      <Hash size={16} />,
      { w: 12, h: 8 },
      'data',
      () => ({ show: { ...show, chart: 'big number' } }),
      ['metric', 'kpi', 'total'],
    ),
    ...(hasNames || hasTime
      ? [
          kind(
            'chart',
            'Chart',
            <ChartColumn size={16} />,
            { w: 24, h: 18 },
            'data',
            () =>
              hasTime
                ? { show: { ...show, by: [{ field: 'Calendar[Month]' }], chart: 'lines' } }
                : {
                    show: {
                      metrics: [{ metric: metric.name, order: 'largest_first' }],
                      by: [{ field: firstField() }],
                      chart: 'bars',
                    },
                  },
            ['graph', 'line', 'bar', 'column', 'pie', 'plot', 'trend'],
          ),
        ]
      : []),
    ...(hasNames
      ? [
          kind(
            'table',
            'Table',
            <Table size={16} />,
            { w: 24, h: 20 },
            'data',
            () => ({
              show: {
                metrics: [{ metric: metric.name, order: 'largest_first' }],
                by: [{ field: firstField() }],
                chart: 'table',
              },
            }),
            ['list', 'rows'],
          ),
          kind(
            'filter',
            'Filter',
            <SlidersHorizontal size={16} />,
            { w: 12, h: 4 },
            'filter',
            () => ({ filter: { by: { field: firstField() }, as: 'menu' } }),
            ['menu', 'buttons', 'slider', 'choose'],
          ),
        ]
      : []),
    kind(
      'dates',
      'Dates',
      <CalendarDays size={16} />,
      { w: 16, h: 4 },
      'filter',
      () => ({ filter: { by: { field: 'Calendar[Date]' }, as: 'date range' } }),
      ['calendar', 'period', 'month', 'year', 'filter'],
    ),
  ];
}

const linesOf = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);

export function Editor({
  dashboard,
  numbers,
  formats,
}: {
  dashboard: LiveDashboard;
  numbers: Numbers;
  /** What the Export menu offers. */
  formats?: Format[];
}) {
  const frame = useOpenPage(dashboard);
  const { openPage } = frame;
  const page = frame.page?.id ?? null;
  const about = frame.page?.about;
  const opened = useMemo(
    () => ({
      page: frame.page,
      openPage: (id: string) => {
        if (id !== page) numbers.leaveFor(id);
        openPage(id);
      },
    }),
    [frame.page, page, openPage, numbers],
  );
  const widgets = useMemo(() => dashboard.widgetsOn(page), [dashboard, page]);
  const board = useBoard(widgets, numbers.nameOf);
  const state = useSyncExternalStore(dashboard.subscribe, dashboard.getState);
  const { writing, begin, pointed } = useWriting(widgets, board);
  const say = useRef<(words: string) => void>(() => {});

  // A widget that a comment or a suggestion is about, or a new one. It is drawn by the time this runs.
  const goTo = useRef<{ id: string; focus?: boolean } | null>(null);
  useEffect(() => {
    const element = goTo.current && elementOf(goTo.current.id);
    if (!element) return;
    element.scrollIntoView({ block: 'nearest' });
    if (goTo.current?.focus) element.focus({ preventScroll: true });
    goTo.current = null;
  });

  // The numbers go by the order in which the page is read.
  const shown = useMemo(() => readingOrder(board.widgets), [board.widgets]);
  useLayoutEffect(() => numbers.show(page ?? '', shown, about), [numbers, page, shown, about]);
  const names = useSyncExternalStore(numbers.subscribe, numbers.getNames);

  const chosen = board.widgets.filter((widget) => board.selected.has(widget.id));
  const [first] = chosen;
  const one = chosen.length === 1 ? first : undefined;
  const selected: Selected | null = first
    ? {
        name: one ? numbers.nameOf(one) : `${chosen.length} widgets`,
        place: one ? { widget: one.id } : { page: page! },
        groups: [],
      }
    : null;

  // The widget that is as large as the page. Everything about the page waits until it is back.
  const [large, setLarge] = useState<string | null>(null);
  const shownLarge = large ? board.widgets.find(({ id }) => id === large) : undefined;
  // It can be deleted, or be on a page that was left.
  if (large && !shownLarge) setLarge(null);
  const isPage = !shownLarge;
  const nameOf = useCallback(
    (id: string, name: string) => {
      const own = dashboard.sayings().find((one) => one.id === id);
      if (!own) return name;
      // After it can stand which number of it is meant.
      const { name: is, sentence } = own;
      return name.replace(is, () => numbers.nameOf({ name: is, fields: { sentence } }));
    },
    [dashboard, numbers],
  );
  const openLarge = (widget: Shown) => {
    board.select([widget.id], true);
    setLarge(widget.id);
  };
  const backToPage = () => {
    goTo.current = { id: large!, focus: true };
    setLarge(null);
  };
  // Back in the browser does what Back on the page does.
  const goBack = () => {
    const from = numbers.goBack();
    if (!from) return;
    openPage(from.page);
    const { widget = null, large } = from;
    if (large) setLarge(widget);
    else if (widget) goTo.current = { id: widget, focus: true };
  };
  const stepsIn = useSyncExternalStore(numbers.subscribe, () => numbers.stepsIn);
  useBrowserBack(stepsIn + (isPage ? 0 : 1), isPage ? goBack : backToPage);
  const canOpen = isPage && !!one && opensLarge(one);
  const enlarge: Command = {
    ...{ id: 'large', title: 'Open large', group: 'View', keys: '', icon: <Maximize size={16} /> },
    keywords: ['focus', 'full screen', 'zoom', 'bigger', 'maximize', 'enlarge'],
    enabled: canOpen,
    run: () => openLarge(one!),
  };

  // Where the page was right-clicked, or something was let go over it, which is where new things go.
  const spot = useRef<Spot | null>(null);
  /** The number that was right-clicked: its row, unless it is in none, and which metric it is. */
  const number = useRef<{ row: number | null; metric: number }>({ row: null, metric: 0 });
  /** The same row and its widget, for a menu that says what is in it. It is a new one each time, since the row can have changed meanwhile. */
  const [{ row, widget: pressed }, setPressed] = useState<{ row: number | null; widget?: string }>({
    row: null,
  });
  const partNote = useRef<(e: MouseEvent) => void>(() => {});
  useEffect(() => {
    const where = (e: MouseEvent) => {
      const at = e.target instanceof Element ? e.target.closest('.db-main') : null;
      const area = at?.querySelector('.db-board')?.getBoundingClientRect();
      spot.current = area
        ? {
            x: Math.floor(((e.clientX - area.left) / area.width) * COLUMNS),
            y: Math.max(0, Math.floor((e.clientY - area.top) / ROW)),
          }
        : null;
    };
    const note = (e: MouseEvent) => {
      const cell = e.target instanceof Element ? e.target.closest('td, th') : null;
      const row = cell?.closest<HTMLElement>('tr[data-row]');
      const before = row?.querySelectorAll('th').length ?? 0;
      // The keys and the pointer say which category of a chart they are on.
      const spot = e.target instanceof Element ? categoryAt(e.target) : null;
      number.current = {
        row: row ? Number(row.dataset.row) : spot,
        metric: cell instanceof HTMLTableCellElement ? Math.max(0, cell.cellIndex - before) : 0,
      };
      const widget =
        e.target instanceof Element
          ? e.target.closest<HTMLElement>('.db-board [data-widget]')?.dataset.widget
          : undefined;
      setPressed({ row: number.current.row, ...(widget && { widget }) });
      partNote.current(e);
      where(e);
    };
    // The menu on the toolbar is about what was pressed before it.
    const press = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('.db-shown')) note(e);
    };
    addEventListener('contextmenu', note, true);
    addEventListener('pointerdown', press, true);
    addEventListener('drop', where, true);
    return () => {
      removeEventListener('contextmenu', note, true);
      removeEventListener('pointerdown', press, true);
      removeEventListener('drop', where, true);
    };
  }, []);

  const shell = useRef<Inside | null>(null);
  const canChange = useCallback(() => !!shell.current?.editable, []);
  const toSearch = useCallback(() => shell.current?.search(), []);
  const parts = useChartParts({
    ...{ widgets, numbers, chosen, isOn: canChange, onSearch: toSearch },
  });
  partNote.current = parts.note;

  // Pages about one thing. What a row is about opens, and Back comes back to where that was.
  const pages = state.pages ?? [];
  const openOne = (one: Opens, from?: string) => {
    const { about } = pages.find(({ id }) => id === one.page)!;
    const came = { page: page!, ...(from && { widget: from }), large: !!shownLarge };
    numbers.openPage(one, about!, came, row);
    setLarge(null);
    board.select([], true);
    openPage(one.page);
  };

  /** Puts new widgets on the page, selects them, and shows them. */
  const add = (
    title: string,
    news: Shown[],
    { atSpot, stay, run }: { atSpot?: boolean; stay?: boolean; run?: string } = {},
  ) => {
    setLarge(null);
    const there = widgets.widgets();
    const places = placesFor(there, news, {
      stay,
      // In a narrow window the places that show are not the real ones.
      spot: atSpot && !board.narrow ? spot.current : null,
      under: there.filter((w) => board.selected.has(w.id)).map((w) => w.place),
    });
    const next = [...there, ...news].map((w) => ({ ...w, place: places.get(w.id)! }));
    widgets.change(title, new Map(next.map((w) => [w.id, w])), run);
    board.select(
      news.map((w) => w.id),
      true,
    );
    goTo.current = { id: news[0]!.id };
  };

  const canAdd = page !== null;
  const metrics = useMetrics({
    ...{ dashboard, numbers, page },
    selected: [...board.selected].join(' '),
    onPlace: ({ title, size, type, sentence }, where) => {
      const place = { x: 0, y: 0, ...size };
      const made = { id: newId('widget'), name: title, place, fields: { type, sentence } };
      add(title, [made], { atSpot: where === 'spot' });
      goTo.current!.focus = true;
    },
    onChange: (id, sentence) => {
      const widget = widgets.widgets().find((one) => one.id === id)!;
      widgets.edit('Sentence', id, withSentence(widget, sentence, numbers.sentences!));
      board.select([id], true);
    },
    sentenceOf: (id) => {
      const fields = widgets.widgets().find((widget) => widget.id === id)?.fields;
      return fields?.type === 'data' && typeof fields.sentence === 'string'
        ? fields.sentence
        : null;
    },
  });
  const kinds = useMemo(() => kindsOf(names, () => numbers.firstField()!), [names, numbers]);
  const inserts = (atSpot = false): Command[] => [
    ...kinds.map(({ id, title, icon, keywords, size, type, sentence }) => ({
      ...{ id: `insert.${id}`, title, icon, keywords },
      group: 'Insert',
      keys: '',
      enabled: canAdd,
      run: () => {
        const { text } = numbers.sentences!.write(sentence());
        const place = { x: 0, y: 0, ...size };
        const made = { id: newId('widget'), name: title, place, fields: { type, sentence: text } };
        add(title, [made], { atSpot });
        goTo.current!.focus = true;
      },
    })),
    ...metrics.insert(atSpot),
    ...KINDS.map(({ id, title, Icon, field, size }) => ({
      id: `insert.${id}`,
      title,
      group: 'Insert',
      keys: '',
      keywords: id === 'words' ? ['text', 'note', 'paragraph'] : ['title', 'section', 'text'],
      icon: <Icon size={16} />,
      enabled: canAdd,
      run: () => {
        const made = newId('widget');
        const run = newRun();
        const place = { x: 0, y: 0, ...size };
        add(title, [{ id: made, name: title, place, fields: { type: 'words' } }], { atSpot, run });
        // What is typed first belongs to the same step.
        begin(made, field, run);
      },
    })),
  ];

  // Copy, cut and paste, by their keys and from the menus.
  const fit = useRef<{ id: string; run: string } | null>(null);
  const loose = chosen.filter((widget) => !widget.locked);
  const copyOf = (all: Shown[]) => {
    const words = wordsFor(all);
    return { words, html: packed(CLIPBOARD, forClipboard(all), words) };
  };
  const put = (data: DataTransfer, all: Shown[]) => {
    if (!all.length) return false;
    const { words, html } = copyOf(all);
    data.setData('text/plain', words);
    data.setData('text/html', html);
    return true;
  };
  const remove = (all: Shown[]) =>
    widgets.change('Cut', new Map(all.map((widget) => [widget.id, undefined])));
  const paste = (data: DataTransfer, atSpot = false): boolean => {
    if (!canAdd) return false;
    const own = unpacked(CLIPBOARD, data.getData('text/html'));
    const copied = own && fromCopy(own, newId);
    if (copied) {
      add('Paste', copied, { stay: true, atSpot });
      goTo.current!.focus = true;
      return true;
    }
    // Words from anywhere else become a widget of their own.
    const words = data.getData('text/plain').replaceAll(/\r\n?/g, '\n').trim();
    if (!words) return false;
    const id = newId('widget');
    const run = newRun();
    const place = { x: 0, y: 0, ...KINDS[0].size };
    add('Paste', [{ id, name: 'Words', place, fields: { type: 'words', words } }], { atSpot, run });
    fit.current = { id, run };
    goTo.current!.focus = true;
    return true;
  };
  // Pasted words are as high as they need, which only the page can say.
  useLayoutEffect(() => {
    const element = fit.current && elementOf(fit.current.id);
    const box = element?.querySelector('.db-shown');
    if (!fit.current || !box) return;
    const { id, run } = fit.current;
    fit.current = null;
    const all = widgets.widgets();
    const was = all.find((widget) => widget.id === id)?.place;
    const more = Math.ceil((box.scrollHeight - box.clientHeight) / ROW);
    if (was && more > 0 && !board.narrow) {
      const alone = all.map((w) =>
        w.id === id ? { ...w, place: { ...was, h: was.h + more } } : w,
      );
      const places = placesFor(
        alone.filter((w) => w.id !== id),
        alone.filter((w) => w.id === id),
        { spot: was },
      );
      widgets.edit('Paste', id, {}, places, run);
    }
    widgets.endRun();
  });
  const latest = { copy: chosen, cut: loose, paste };
  const now = useRef(latest);
  now.current = latest;
  const carries = useMemo(
    () => ({
      copy: (data: DataTransfer) => put(data, now.current.copy),
      cut: (data: DataTransfer) => {
        const all = now.current.cut;
        if (!put(data, all)) return false;
        remove(all);
        return true;
      },
      paste: (data: DataTransfer) => now.current.paste(data),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `remove` is about the open page alone
    [widgets],
  );
  useClipboardKeys(carries, isPage);

  const toCopy = async (all: Shown[]) => {
    const { words, html } = copyOf(all);
    const isThere = await toClipboard(words, html);
    if (!isThere) say.current(NO_CLIPBOARD);
    return isThere;
  };
  const clipboard = (atSpot = false): Command[] => {
    const command = (
      id: string,
      title: string,
      keys: string,
      icon: Command['icon'],
      enabled: boolean,
      run: () => Promise<unknown>,
    ): Command => ({
      ...{ id, title, keys, icon, enabled },
      group: 'Edit',
      native: true,
      run: () => void run(),
    });
    return [
      command(
        'cut',
        'Cut',
        'Mod-X',
        <Scissors size={16} />,
        isPage && loose.length > 0,
        async () => {
          if (await toCopy(loose)) remove(loose);
        },
      ),
      command('copy', 'Copy', 'Mod-C', <Copy size={16} />, isPage && chosen.length > 0, () =>
        toCopy(chosen),
      ),
      command(
        'paste',
        'Paste',
        'Mod-V',
        <ClipboardPaste size={16} />,
        isPage && canAdd,
        async () => {
          const data = await fromClipboard();
          if (!data) say.current(NO_CLIPBOARD);
          else if (!now.current.paste(data, atSpot)) say.current('There is nothing to paste.');
        },
      ),
    ];
  };

  const write = (field: Field): Command => ({
    id: `write.${field}`,
    title: field === 'title' ? 'Edit title' : 'Edit words',
    group: 'Edit',
    keys: field === 'title' ? 'F2' : '',
    icon: field === 'title' ? <PencilLine size={16} /> : <Type size={16} />,
    keywords: ['rename', 'text', 'write', 'change'],
    enabled: isPage && !!one && (field === 'title' || one.fields.type === 'words'),
    run: () => begin(one!.id, field),
  });
  const writes = [write('words'), write('title')];

  // The rows behind a number, beside the page until something else is selected.
  const [rows, setRows] = useState<{
    widget: string;
    about?: string;
    found: MetricRows | string;
  } | null>(null);
  if (rows && rows.widget !== one?.id) setRows(null);
  const showsRows = (widget: Shown | undefined) =>
    widget?.fields.type === 'data' &&
    ['number', 'table', 'chart', 'cross'].includes(numbers.get(widget.id).is);
  const hasRows = showsRows(one);
  const openRows = ({ id }: Shown) => {
    const { row, metric } = number.current;
    setColors(null);
    setRows({
      widget: id,
      about: numbers.nameOfNumber(id, row, metric),
      found: numbers.behind(id, row, metric),
    });
  };
  const showRows: Command = {
    ...{ id: 'rows', title: 'Show rows', group: 'View', keys: '', icon: <Table size={16} /> },
    keywords: ['source', 'behind', 'detail'],
    enabled: hasRows,
    run: () => openRows(one!),
  };
  if (selected && rows)
    Object.assign(selected, {
      about: rows.about,
      details:
        typeof rows.found === 'string' ? (
          <p className="db-quiet">{rows.found}</p>
        ) : (
          <Rows name="Rows" rows={rows.found} />
        ),
      onClose: () => setRows(null),
    });

  // Which filters it follows. Each is a command too, under a name that says what it does.
  const follows = one ? numbers.followsOf(one) : [];
  const follow = follows.map((each): Command => ({
    ...{ id: `follow.${each.field}`, title: `Follow ${each.name}`, group: 'Edit', keys: '' },
    keywords: ['ignore', 'filter', 'leave out', 'interaction'],
    checked: each.on,
    enabled: true,
    run: () =>
      widgets.edit('Follows', one!.id, { ignores: numbers.leavesWithout(one!.fields, each) }),
  }));
  const followMenu: MenuEntry = {
    ...{ id: 'follows', title: 'Follows', icon: <Link size={16} /> },
    within: [follow.map((command, i) => ({ ...command, title: follows[i]!.name }))],
  };

  // The colors of a table by a limit, beside the page too.
  const [colors, setColors] = useState<{ widget: string; first: number } | null>(null);
  if (colors && colors.widget !== one?.id) setColors(null);
  const isTable = !!one && numbers.get(one.id).is === 'table';
  const byLimit: Command = {
    ...{ id: 'colors', title: 'Color by limit', group: 'Edit', keys: '' },
    icon: <PaintBucket size={16} />,
    keywords: ['conditional formatting', 'target', 'threshold', 'red', 'highlight', 'rule'],
    enabled: isTable,
    run: () => {
      setRows(null);
      setColors({ widget: one!.id, first: number.current.metric });
    },
  };
  if (selected && one && colors)
    Object.assign(selected, {
      about: 'Color by limit',
      details: (
        <Colors
          columns={numbers.numbersIn(one.id)}
          rules={linesOf(one.fields['chart.shade.rules'])}
          first={colors.first}
          money={numbers.getMoney()}
          onChange={(rules) =>
            widgets.edit('Colors', one.id, {
              'chart.shade.by': rules.length ? 'rules' : '',
              'chart.shade.rules': rules,
            })
          }
        />
      ),
      onClose: () => setColors(null),
    });

  const opensOf = (widget: Shown | undefined): MenuEntry[] =>
    widget?.fields.type === 'data'
      ? opensMenu(numbers.opensFrom(pages, { widget: widget.id, row }), (to) =>
          openOne(to, widget.id),
        )
      : [];
  // In a group that is selected, a right-click on one of its widgets is still about what that one shows.
  const inGroup =
    isPage && !one ? chosen.find((each) => each.id === pressed && opensLarge(each)) : undefined;
  const aboutPressed: MenuEntry[] = inGroup
    ? [
        { ...enlarge, enabled: true, run: () => openLarge(inGroup) },
        ...opensOf(inGroup),
        ...(showsRows(inGroup)
          ? [
              {
                ...showRows,
                enabled: true,
                run: () => {
                  board.select([inGroup.id], true);
                  openRows(inGroup);
                },
              },
            ]
          : []),
      ]
    : [];
  const aboutNumbers: MenuEntry[] = [
    ...opensOf(one),
    ...(isTable ? [byLimit] : []),
    ...(follow.length ? [followMenu] : []),
    ...(hasRows ? [showRows] : []),
  ];
  const firstMenu: MenuEntry[][] = first
    ? [
        clipboard(),
        writes.filter(({ enabled }) => enabled),
        [...parts.menu],
        [...(canOpen ? [enlarge] : []), ...aboutNumbers, ...aboutPressed],
      ]
    : [
        [
          { id: 'insert', title: 'Insert', icon: <Plus size={16} />, within: [inserts(true)] },
          clipboard(true)[2]!,
        ],
      ];

  return (
    <NumbersContext value={numbers}>
      <PartsContext value={isPage ? parts.context : null}>
        <WritingContext value={writing}>
          <Frame
            dashboard={dashboard}
            opened={opened}
            selected={selected}
            onShow={({ widget }, only) => {
              if (!widget) return;
              // What is said about its place on the page cannot be seen while it lies over that.
              if (only || widget !== large) setLarge(null);
              goTo.current = { id: widget };
              // A selected widget has its toolbar over what is suggested.
              board.select(only ? [] : [widget], true);
            }}
            empty={!board.widgets.length && !suggestsOn(state.suggestions, page)}
            inserts={inserts()}
            firsts={metrics.firsts}
            // Undo is the frame's, since it is about the title and the pages too.
            commands={[
              ...clipboard(),
              ...writes,
              enlarge,
              showRows,
              byLimit,
              ...(isPage ? [parts.button] : []),
              ...follow,
              // The keys of the board would change what nobody sees.
              ...(isPage ? board.commands.filter(({ id }) => id !== 'undo' && id !== 'redo') : []),
              ...metrics.commands,
            ]}
            found={isPage ? parts.found : []}
            moreKeys={BOARD_KEYS}
            pageFields={numbers.subjects()}
            nameOf={nameOf}
            formats={formats}
            data={metrics.list}
            panel={metrics.panel}
            dataModel={metrics.dataModel}
          >
            {(inside) => {
              const { comment, ask, say: says, active, review, tried, endTry } = inside;
              say.current = says;
              shell.current = inside;
              metrics.hear(inside);
              return (
                opened.page && (
                  <OnPage
                    // Each page begins at its top.
                    key={page}
                    state={state}
                    page={opened.page.id}
                    widgets={board.widgets.map(({ id }) => id)}
                    nameOf={(id) => {
                      const widget = board.widgets.find((one) => one.id === id);
                      return widget ? board.nameOf(widget) : 'Widget';
                    }}
                    active={active}
                    tried={tried?.id}
                    onOpen={review}
                  >
                    <Bar
                      before={<About numbers={numbers} isCovered={!!shownLarge} onBack={goBack} />}
                      after={
                        <OpenPicked numbers={numbers} pages={pages} onOpen={(to) => openOne(to)} />
                      }
                      save={metrics.save}
                    />
                    <WithLarge
                      large={
                        shownLarge && (
                          <ContextMenu
                            label={numbers.nameOf(shownLarge)}
                            groups={[aboutNumbers, [comment, ask]]}
                          >
                            <div>
                              <Large
                                widget={shownLarge}
                                widgets={shown}
                                numbers={numbers}
                                onBack={backToPage}
                              />
                            </div>
                          </ContextMenu>
                        )
                      }
                    >
                      <Board
                        board={tried ? asTried(board, movesIn(tried), endTry) : board}
                        label={opened.page.title}
                        onEdit={(widget) => begin(widget.id, pointed(widget))}
                        onDouble={(widget, part) => {
                          // A double-click on a title changes it, as everywhere.
                          const isText = !opensLarge(widget) || part.closest('.db-written');
                          if (isText) begin(widget.id, pointed(widget));
                          else openLarge(widget);
                        }}
                        tools={
                          isPage
                            ? (widget) => {
                                const { title, icon, run } = write(pointed(widget));
                                const { type, sentence } = widget.fields;
                                return (
                                  <>
                                    {type !== 'words' && typeof sentence === 'string' && (
                                      <SentenceBar
                                        id={widget.id}
                                        text={sentence}
                                        onChange={(next) =>
                                          widgets.edit(
                                            'Sentence',
                                            widget.id,
                                            withSentence(widget, next, numbers.sentences!),
                                          )
                                        }
                                        onSay={says}
                                      />
                                    )}
                                    <ToolbarButton label={title} shortcut="Enter" onClick={run}>
                                      {icon}
                                    </ToolbarButton>
                                    {opensLarge(widget) && (
                                      <ToolbarButton label={enlarge.title} onClick={enlarge.run}>
                                        {enlarge.icon}
                                      </ToolbarButton>
                                    )}
                                  </>
                                );
                              }
                            : undefined
                        }
                        moreTools={
                          isPage &&
                          [...(parts.button.enabled ? [parts.button] : []), comment, ask].map(
                            ({ id, title, keys, icon, enabled, run }) => (
                              <ToolbarButton
                                key={id}
                                label={title}
                                shortcut={keys}
                                tone={id === 'ask' ? 'claude' : undefined}
                                disabled={!enabled}
                                onClick={run}
                              >
                                {icon}
                              </ToolbarButton>
                            ),
                          )
                        }
                        firstMenu={firstMenu}
                        moreMenu={[[comment, ask]]}
                      >
                        {draw}
                      </Board>
                    </WithLarge>
                  </OnPage>
                )
              );
            }}
          </Frame>
          {metrics.finder}
          {isPage && parts.popover}
        </WritingContext>
      </PartsContext>
    </NumbersContext>
  );
}
