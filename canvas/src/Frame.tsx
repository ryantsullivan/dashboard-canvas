// The frame of a dashboard: the top bar, the pages on the left, one panel on the right, and every menu. What is
// inside it, and what can be done to that, comes from the editor as `FrameProps`.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from 'react';
import {
  AI,
  AI_COMMANDS,
  BarOwn,
  Button,
  CanvasBar,
  CanvasBody,
  CanvasShell,
  ClaudeStatus,
  type Command,
  CommandMenu,
  ConnectionNotice,
  ConnectionNoticeSlot,
  ContextMenu,
  ExportCard,
  type ExportedFile,
  FirstSteps,
  type MenuEntry,
  type Opening,
  PageMenu,
  PanelToggle,
  REVIEW_KEYS,
  Rail,
  ReviewBar,
  ShortcutSheet,
  SidePanel,
  StatusBarShell,
  StatusGroup,
  TitleField,
  projectFiles,
  reviewCommands,
  takePlace,
  useAllFiles,
  useCommandKeys,
  useExport,
  useThemeCommands,
} from '@canvas/design';
import {
  CheckCheck,
  Files,
  FileText,
  MessageSquare,
  Redo2,
  SlidersHorizontal,
  Sparkles,
  Table,
  Undo2,
  X,
} from '@canvas/design/icons';
import {
  type Dashboard,
  type Looked,
  type Page,
  type Place,
  type Suggestion,
  type Version,
} from './dashboard';
import { Pages, pageCommands, type PagesOf } from './Pages';
import { answersIn, canAccept, keptHere, many, movesIn, placeOf } from './review';
import { Review, type Draft } from './ReviewPanel';
import { EarlierVersion, ExplorationBar, Explorations, VersionHistory } from './Versions';

/** What is selected on the page. */
export interface Selected {
  /** As people call it: "Sales by month", or "3 widgets". */
  name: string;
  place: Place;
  /** What a right-click offers. Commenting and Claude come after these, and `remove` last. */
  groups: MenuEntry[][];
  remove?: Command;
  /** What the panel on the right shows about it, and what that is called where it is not the name. */
  details?: ReactNode;
  about?: string;
  /** For details that somebody just asked for. They show whatever was open, and go for good when they are closed. */
  onClose?: () => void;
}

/** Something on the right that is not about what is selected on the page, such as a metric. */
export interface Panel {
  /** Another one opens over whatever was there. */
  id: string;
  title: string;
  content: (inside: Inside) => ReactNode;
  onClose: () => void;
}

/** What the inside gets from the frame. */
export interface Inside {
  /** Whether the dashboard can be changed now. */
  editable: boolean;
  /** Shows a widget or a page without selecting it. */
  show: (place: Place) => void;
  /** Commenting and asking the AI, beginning with these words. */
  about: (words: string) => Command[];
  /** The page that is open, or null where there are no pages. */
  page: string | null;
  /** Commenting on what is selected, and asking Claude about it: the last two buttons of its toolbar. */
  comment: Command;
  ask: Command;
  /** The suggestion or thread that the person is on, and going to one in the review. */
  active: string | null;
  review: (id: string) => void;
  /** The suggestion whose places the page shows before it is accepted, and going back to how it is. */
  tried: Suggestion | null;
  endTry: () => void;
  /** Says something for a moment in the status bar, and to a screen reader. */
  say: (words: string) => void;
  /** Opens the command menu. */
  search: () => void;
}

/** A format that the dashboard can be exported to. `what` is its name in a sentence, such as "HTML file". */
export interface Format {
  id: string;
  title: string;
  what: string;
  /** It brings something in, and is in the Review menu. */
  review?: boolean;
  /** Makes the file at once. */
  make?: Make;
  /** Or what somebody sees first. It is over the page until it calls one of these. */
  before?: (then: { make: (make: Make) => void; close: () => void }) => ReactNode;
}
type Make = (stop: AbortSignal) => Promise<ExportedFile>;

/** Which page is open. It comes from `useOpenPage`, since what is inside the frame needs it as well. */
export interface OpenPage {
  /** Null where there are no pages. */
  page: Page | null;
  openPage: (id: string) => void;
}

export interface FrameProps {
  dashboard: Dashboard;
  opened: OpenPage;
  /** The open page as it is drawn. Without it the frame says that nothing is there yet. */
  children?: (inside: Inside) => ReactNode;
  selected?: Selected | null;
  /** A right-click on the page, or the key for it: selects what is there before its menu opens. */
  onPress?: (opening: Opening) => { x: number; y: number } | void;
  /** Goes to a widget, whose page is open by then. With `only` it is shown and not selected. */
  onShow?: (place: Place, only: boolean) => void;
  /** Whether nothing is on the open page. Without it, that goes by the whole dashboard. */
  empty?: boolean;
  /** What can be put in: the Insert menu, and the first steps on an empty dashboard. */
  inserts?: Command[];
  /** What comes before those as a first step. It opens in the list on the left. */
  firsts?: Command[];
  /** What else a right-click on the empty page offers, such as Paste. */
  groups?: MenuEntry[][];
  /** The editor's own commands with their keys. Those in the menus above are not listed again here. */
  commands?: Command[];
  /** What the command menu only finds by typing, such as each setting of the chart that is selected. */
  found?: Command[];
  /** Keys of the inside that are no commands, for the sheet of keyboard shortcuts. */
  moreKeys?: ComponentProps<typeof ShortcutSheet>['more'];
  /** More of how the dashboard is shown, for the View menu. */
  view?: Command[];
  formats?: Format[];
  /** What there is to build with, on the left under the pages. */
  data?: (inside: Inside) => ReactNode;
  /** What people call a widget that has no title, which goes by its sentence. */
  nameOf?: (widget: string, name: string) => string;
  /** The fields that a page can be about. */
  pageFields?: PagesOf['fields'];
  /** What is open on the right in place of what is selected. */
  panel?: Panel | null;
  /** The view of the data model, which takes the place of the page. What `panel` has is about it while it is open. */
  dataModel?: {
    open: boolean;
    onOpen: (open: boolean) => void;
    content: (inside: Inside) => ReactNode;
  };
}

/** `canvas.css` has these widths too. */
const PANEL_OVER = matchMedia('(max-width: 1120px)');
const PAGES_OVER = matchMedia('(max-width: 800px)');

function useMedia(query: MediaQueryList): boolean {
  return useSyncExternalStore(
    useCallback(
      (changed) => {
        query.addEventListener('change', changed);
        return () => query.removeEventListener('change', changed);
      },
      [query],
    ),
    () => query.matches,
  );
}

const SAVED = {
  connected: 'Saved',
  saving: 'Saving',
  connecting: 'Connecting',
  offline: 'Offline',
} as const;

const MODES = {
  auto: `${AI} builds new pages directly. Once a page has widgets, it suggests.`,
  suggest: 'Every change waits for you.',
  direct: `${AI} changes the dashboard at once. You can undo each change.`,
};

const REVIEW = 'db-review';
const VERSIONS = 'db-versions';
const EXPLORATIONS = 'db-explorations';
const DETAILS = 'db-details';
const PAGES = 'db-pages';
/** How long the status bar says something. */
const SAID = 8000;

/** The page that was open last in this tab. */
const openLast = {
  key: (path: string) => `dashboard:page:${path}`,
  read(path: string): string | null {
    try {
      return sessionStorage.getItem(openLast.key(path));
    } catch {
      return null;
    }
  },
  keep(path: string, page: string): void {
    try {
      sessionStorage.setItem(openLast.key(path), page);
    } catch {
      // Without storage it opens at the first page.
    }
  },
};

/** For what is under something else for now, and cannot be changed there. */
const off = (command: Command): Command => ({ ...command, enabled: false });

/** Nothing is changed in an earlier version. */
const LOOK_ONLY = {
  add: () => '',
  rename: () => {},
  duplicate: () => '',
  setAbout: () => {},
  move: () => {},
  remove: () => {},
};

/** The page that a suggestion wants to put something on, where that is not there yet. */
const pageOfNew = ({ changes: [first] }: Suggestion): string | undefined =>
  (first?.after as { page?: string } | undefined)?.page;

/** Command keys that work while words are typed too, since they mean nothing in a field. */
const everywhere = (command: Command): Command => ({ ...command, whileTyping: true });

/** The page that is open: the one that was open last in this tab, or the first. */
export function useOpenPage(dashboard: Dashboard): OpenPage {
  const { pages } = useSyncExternalStore(dashboard.subscribe, dashboard.getState);
  const [wanted, setWanted] = useState(() => openLast.read(dashboard.path));
  const openPage = useCallback(
    (id: string) => {
      setWanted(id);
      openLast.keep(dashboard.path, id);
    },
    [dashboard],
  );
  return { page: pages?.find((one) => one.id === wanted) ?? pages?.[0] ?? null, openPage };
}

export function Frame(props: FrameProps) {
  const {
    dashboard,
    opened,
    moreKeys,
    children,
    selected: picked = null,
    onPress,
    onShow,
    formats = [],
    dataModel,
  } = props;
  const { groups = [], view = [] } = props;
  const state = useSyncExternalStore(dashboard.subscribe, dashboard.getState);
  const { connection, title, pages, suggestions, threads } = state;
  const { review, versions } = dashboard;
  const editable = connection !== 'connecting';
  const home = useAllFiles('/k/home/?kind=dashboard');
  const main = useRef<HTMLElement>(null);
  const toContent = useCallback(() => main.current?.focus({ preventScroll: true }), []);

  const { page, openPage } = opened;
  const [asked] = useState(() => takePlace());
  // An earlier version, in place of the page.
  const [looking, setLooking] = useState<{ version: Version; looked: Looked } | null>(null);
  const [lookPage, setLookPage] = useState<string | null>(null);
  const earlier =
    looking?.looked.pages.find(({ id }) => id === (lookPage ?? page?.id)) ??
    looking?.looked.pages[0];
  const { nameOf: nameWidget } = props;
  const nameOf = useCallback(
    (place: Place) => {
      const name = dashboard.find(place)?.name ?? null;
      return name && place.widget && nameWidget ? nameWidget(place.widget, name) : name;
    },
    [dashboard, nameWidget],
  );
  const showsModel = !!dataModel?.open;
  const setModelOpen = useRef((open: boolean) => dataModel?.onOpen(open));
  setModelOpen.current = (open) => {
    if (open !== showsModel) dataModel?.onOpen(open);
  };
  const show = useCallback(
    (place: Place, only = false) => {
      const found = dashboard.find(place);
      if (!found) return;
      setModelOpen.current(false);
      setLooking(null);
      if (found.page) openPage(found.page);
      if (place.widget) onShow?.(place, only);
    },
    [dashboard, onShow, openPage],
  );
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current || !pages) return;
    arrived.current = true;
    if (asked) show(dashboard.find({ page: asked }) ? { page: asked } : { widget: asked });
  }, [asked, pages, dashboard, show]);

  // What is said for a moment.
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (!said) return;
    const later = setTimeout(() => setSaid(null), SAID);
    return () => clearTimeout(later);
  }, [said]);
  const { notice } = state;
  useEffect(() => setSaid(notice), [notice]);

  // The one place on the right. The review and the versions go over what is about the selection, and closing them
  // brings that back.
  const panelOver = useMedia(PANEL_OVER);
  const pagesOver = useMedia(PAGES_OVER);
  const [over, setOver] = useState<'review' | 'versions' | 'explorations' | null>(() =>
    versions?.used ? 'explorations' : null,
  );
  const reviewOpen = over === 'review';
  // The version goes with its list.
  if (looking && over !== 'versions') setLooking(null);
  /** Closes one of them, unless the other has taken its place by then. */
  const closeOver = (one: typeof over) => setOver((now) => (now === one ? null : now));
  const setReviewOpen = (open: boolean) => (open ? setOver('review') : closeOver('review'));
  const [wantsDetails, setWantsDetails] = useState(true);
  const [detailsOver, setDetailsOver] = useState(false);
  const [pagesOpen, setPagesOpen] = useState(false);
  const replaced = showsModel || !!looking;
  // A suggestion whose places the page shows. Nothing can be changed there, since it is not how things are.
  const [tries, setTries] = useState<string | null>(null);
  const tried =
    (reviewOpen && !replaced && suggestions.find((one) => one.id === tries && canAccept(one))) ||
    null;
  if (tries && !tried) setTries(null);
  const covered = replaced || !!tried;
  /** Where nothing at all can be changed. The data model can be, and undo takes that back too. */
  const looksOnly = !!looking || !!tried;
  const selected = covered ? null : picked;
  const [inserts, own] = [props.inserts ?? [], props.commands ?? []].map((all) =>
    covered ? all.map(off) : all,
  ) as [Command[], Command[]];
  const panel = (!looksOnly && props.panel) || null;
  const hasDetails = !!panel || !!selected?.details;
  /** For what somebody just asked for: how it goes away again. */
  const closeAsked = panel?.onClose ?? selected?.onClose;
  const wasAsked = !!closeAsked;
  const asks = panel?.id ?? (wasAsked ? 'selected' : null);
  const [hadAsked, setHadAsked] = useState<string | null>(null);
  if (asks !== hadAsked) {
    setHadAsked(asks);
    if (asks) {
      setOver(null);
      // In a narrow window the list would lie over it.
      setPagesOpen(false);
    }
  }
  const detailsOpen = hasDetails && !over && (wasAsked || (panelOver ? detailsOver : wantsDetails));
  if (detailsOver && (!panelOver || !hasDetails)) setDetailsOver(false);
  if (pagesOpen && !pagesOver) setPagesOpen(false);

  // The review.
  const [active, setActive] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const words = useRef(new Map<string, string>());
  const failed = (problem: unknown) =>
    setSaid(problem instanceof Error ? problem.message : 'This was not done.');
  const at = suggestions.findIndex((one) => one.id === active);
  const step = (by: 1 | -1) => {
    const { length } = suggestions;
    const next = suggestions[at < 0 ? (by > 0 ? 0 : length - 1) : (at + by + length) % length];
    if (!next) return;
    setActive(next.id);
    const place = placeOf(next);
    const page = pageOfNew(next);
    show(page && !dashboard.find(place) ? { page } : place, true);
  };
  const settle = (ids: string[], accept: boolean) => {
    if (!review || !ids.length) return;
    const left = suggestions.filter((one) => !ids.includes(one.id));
    // On to the one that takes its place, with the keys where they were on the card.
    const next = left[Math.min(Math.max(at, 0), left.length - 1)];
    const hadKeys = !!document.activeElement?.closest(`#${REVIEW}`);
    review.settle(ids, accept).then(() => {
      setActive(next?.id ?? null);
      setSaid(`${accept ? 'Accepted' : 'Rejected'} ${many(ids.length, 'suggestion')}.`);
      if (hadKeys)
        setTimeout(() => {
          const card = next && `[data-card="${CSS.escape(next.id)}"]`;
          document.querySelector<HTMLElement>(card ?? `#${REVIEW}`)?.focus();
        });
    }, failed);
  };
  const openThreads = threads.filter((thread) => thread.status === 'open').length;
  const [read, setRead] = useState(() => keptHere.read('read', dashboard.path));
  const unread = useMemo(
    () => answersIn(threads).filter((id) => !read.includes(id)),
    [threads, read],
  );
  useEffect(() => {
    if (!reviewOpen || !unread.length) return;
    keptHere.add('read', dashboard.path, ...unread);
    setRead((was) => [...was, ...unread]);
  }, [reviewOpen, unread, dashboard]);

  const talkTo = (toClaude: boolean, place: Place, words?: string) => {
    setDraft({ place, toClaude, ...(words && { words }) });
    setReviewOpen(true);
  };
  const here: Place = selected?.place ?? (page ? { page: page.id } : {});
  const talk = (toClaude: boolean, place: Place, keys = ''): Command => ({
    id: toClaude ? 'ask' : 'comment',
    title: toClaude ? AI_COMMANDS.ask : 'Comment',
    group: `${AI} and comments`,
    keys,
    icon: toClaude ? <Sparkles size={16} /> : <MessageSquare size={16} />,
    keywords: toClaude ? ['question', 'change', 'help'] : ['note', 'remark'],
    enabled: !!review && editable,
    run: () => talkTo(toClaude, place),
  });
  const comment = talk(false, here, 'Alt-M');
  const ask = talk(true, here, 'Alt-A');

  // Everything that can be done, once, for the menus, the keys and the command menu.
  const [menu, setMenu] = useState<'commands' | 'keys' | null>(null);
  const command = (
    id: string,
    title: string,
    group: string,
    keys: string,
    run: () => void,
    more: Partial<Command> = {},
  ): Command => ({ id, title, group, keys, enabled: true, run, ...more });
  /** What was said of the last step is not true after it. */
  const stepBack = (go: () => void) => () => {
    setSaid(null);
    go();
  };
  const undo = command('undo', 'Undo', 'Edit', 'Mod-Z', stepBack(dashboard.undo), {
    icon: <Undo2 size={16} />,
    enabled: state.canUndo && editable && !looksOnly,
  });
  const redo = command('redo', 'Redo', 'Edit', 'Mod-Shift-Z', stepBack(dashboard.redo), {
    icon: <Redo2 size={16} />,
    alsoKeys: ['Mod-Y'],
    enabled: state.canRedo && editable && !looksOnly,
  });
  const undoClaude = command(
    'undo-claude',
    AI_COMMANDS.undo,
    `${AI} and comments`,
    'Alt-Z',
    () => void review?.undoClaude().catch(failed),
    { icon: <Undo2 size={16} />, enabled: state.canUndoClaude && !!review },
  );
  const toggleReview = everywhere(
    command(
      'review',
      'Suggestions and comments',
      'Review',
      REVIEW_KEYS.open,
      () => setReviewOpen(!reviewOpen),
      { icon: <MessageSquare size={16} />, enabled: !!review, keywords: ['review', 'feedback'] },
    ),
  );
  const through = reviewCommands({
    enabled: !!review && suggestions.length > 0,
    canAccept: at >= 0 && canAccept(suggestions[at]!),
    canReject: at >= 0,
    next: () => step(1),
    previous: () => step(-1),
    accept: () => settle([suggestions[at]!.id], true),
    reject: () => settle([suggestions[at]!.id], false),
  }).map(everywhere);
  const ids = suggestions.map((one) => one.id);
  const fitting = suggestions.filter(canAccept).map((one) => one.id);
  const together = [
    command('accept-all', 'Accept all suggestions', 'Review', '', () => settle(fitting, true), {
      icon: <CheckCheck size={16} />,
      enabled: fitting.length > 0,
    }),
    command('reject-all', 'Reject all suggestions', 'Review', '', () => settle(ids, false), {
      icon: <X size={16} />,
      enabled: ids.length > 0,
    }),
  ];
  const model = command(
    'data-model',
    'Data model',
    'View',
    '',
    () => {
      setLooking(null);
      setModelOpen.current(!showsModel);
    },
    {
      icon: <Table size={16} />,
      checked: showsModel,
      enabled: !!dataModel,
      keywords: [
        ...[
          'tables',
          'links',
          'relationships',
          'metrics',
          'fields',
          'files',
          'csv',
          'excel',
          'add data',
        ],
        ...['calendar', 'fiscal year', 'week', 'currency', 'data settings'],
      ],
    },
  );
  const details = command(
    'details',
    'Details',
    'View',
    '',
    () => {
      setReviewOpen(false);
      if (closeAsked) return closeAsked();
      if (panelOver) setDetailsOver(!detailsOpen);
      else setWantsDetails(!detailsOpen);
    },
    {
      icon: <SlidersHorizontal size={16} />,
      checked: detailsOpen || (!hasDetails && wantsDetails),
      enabled: hasDetails,
      keywords: ['panel', 'settings', 'properties'],
    },
  );
  const pagesPanel = command('pages', 'Pages', 'View', '', () => setPagesOpen(!pagesOpen), {
    icon: <Files size={16} />,
    checked: pagesOpen,
    keywords: ['list', 'panel'],
  });
  const toggle = (one: NonNullable<typeof over>) => () => setOver(over === one ? null : one);
  const versionsPanel = command('versions', 'Version history', 'View', '', toggle('versions'), {
    checked: over === 'versions',
    keywords: ['earlier', 'go back', 'restore', 'keep'],
  });
  const explorations = command('explorations', 'Explorations', 'View', '', toggle('explorations'), {
    checked: over === 'explorations',
    keywords: ['draft', 'try', 'copy', 'alternative'],
  });
  const views = [
    ...view,
    ...(pagesOver && pages && dashboard.pages ? [pagesPanel] : []),
    ...(hasDetails ? [details] : []),
    ...(versions ? [versionsPanel, explorations] : []),
  ];
  const [naming, setNaming] = useState<string | null>(null);
  const aboutPages: PagesOf | null =
    pages && dashboard.pages
      ? {
          pages,
          fields: props.pageFields,
          open: page?.id ?? '',
          actions: dashboard.pages,
          editable: editable && !covered,
          onOpen: (id) => {
            setModelOpen.current(false);
            openPage(id);
          },
          naming,
          onNaming: (id) => {
            setNaming(id);
            if (id && pagesOver) setPagesOpen(true);
          },
        }
      : null;
  const ofPage = aboutPages && pageCommands(aboutPages);
  // The keys that move or delete a page are the widgets' while one is selected.
  const pageList = ofPage
    ? [ofPage.add, ...ofPage.edit, ...ofPage.move, ofPage.remove].map((one) =>
        selected && one.id !== ofPage.add.id ? { ...one, keys: '' } : one,
      )
    : [];
  const exporting = useExport();
  const [asking, setAsking] = useState<string | null>(null);
  const before = formats.find(({ id }) => id === asking);
  const ofFormat = (format: Format) =>
    command(
      `export.${format.id}`,
      format.title,
      format.review ? 'Review' : 'Export',
      '',
      () => (format.make ? exporting.start(format.what, format.make) : setAsking(format.id)),
      {
        icon: <FileText size={16} />,
        keywords: format.review
          ? ['import', 'reader', 'html', 'suggestions']
          : ['export', 'download', 'save as', 'share'],
      },
    );
  const exports = formats.filter(({ review }) => !review).map(ofFormat);
  const takesIn = formats
    .filter(({ review }) => review)
    .map(ofFormat)
    .map((one) => ({ ...one, enabled: !!review && editable }));
  const commandMenu = everywhere(
    command('menu', 'Command menu', 'Help', 'Mod-K', () => setMenu('commands')),
  );
  const shortcuts = everywhere(
    command('keys', 'Keyboard shortcuts', 'Help', 'Mod-/', () => setMenu('keys')),
  );
  const themes = useThemeCommands();
  const commands: Command[] = [
    ...inserts,
    undo,
    redo,
    ...own,
    ...pageList,
    comment,
    ask,
    undoClaude,
    toggleReview,
    ...through,
    ...together,
    model,
    ...views,
    ...themes,
    ...takesIn,
    ...exports.map((one) => ({ ...one, title: `Export: ${one.title}` })),
    command('all-files', 'All files', 'Help', '', () => location.assign(home), {
      icon: <Files size={16} />,
    }),
    shortcuts,
  ];
  useCommandKeys([...commands, commandMenu]);

  useEffect(() => {
    if (title) document.title = title;
  }, [title]);
  // The keyboard begins in the content.
  useEffect(() => {
    if (document.activeElement === document.body) toContent();
  }, [toContent]);

  const backToNow = () => {
    setLooking(null);
    setTimeout(toContent);
  };
  const pageTalk = (one: Page) => [talk(false, { page: one.id }), talk(true, { page: one.id })];
  const insertMenu: MenuEntry[] = inserts.length
    ? [{ id: 'insert', title: 'Insert', within: [inserts] }]
    : [];
  const insertGroups = [inserts, ofPage ? [ofPage.add] : []];
  const pressed: MenuEntry[][] = selected
    ? [...selected.groups, [comment, ask], selected.remove ? [selected.remove] : []]
    : [insertMenu, ...groups, [undo, redo], [comment, ask]];
  const list = looking ? (
    <Pages
      about={{
        pages: looking.looked.pages,
        open: earlier?.id ?? '',
        actions: LOOK_ONLY,
        editable: false,
        onOpen: setLookPage,
        naming: null,
        onNaming: () => {},
      }}
    />
  ) : (
    aboutPages && (
      <Pages
        about={aboutPages}
        isAway={showsModel}
        talk={pageTalk}
        claude={state.claude?.place?.page}
      />
    )
  );
  const saving = connection === 'connected' && !state.saved ? 'saving' : connection;
  const inside: Inside = {
    editable: editable && !looksOnly,
    show: (place) => show(place, true),
    about: (words) =>
      [false, true].map((toClaude) => ({
        ...talk(toClaude, page ? { page: page.id } : {}),
        run: () => talkTo(toClaude, page ? { page: page.id } : {}, words),
      })),
    page: page?.id ?? null,
    comment,
    ask,
    active: reviewOpen || at >= 0 ? active : null,
    review: (id) => {
      setActive(id);
      setOver('review');
    },
    tried,
    endTry: () => setTries(null),
    say: setSaid,
    search: () => setMenu('commands'),
  };
  const left = list && (
    <>
      {list}
      {!looking && props.data?.(inside)}
    </>
  );
  const isEmpty = (props.empty ?? state.empty) && editable;

  return (
    <PageMenu
      groups={[[undo, redo], ofPage ? [ofPage.add] : [], [comment, ask], [commandMenu, shortcuts]]}
    >
      <CanvasShell skipLabel="Skip to the dashboard" offline={connection === 'offline'}>
        <CanvasBar
          title={
            <TitleField
              label="Dashboard"
              homeLabel="All files"
              homeHref={home}
              title={title}
              editable={editable}
              onRename={dashboard.rename}
              onLeave={toContent}
            />
          }
          insert={{
            groups: insertGroups,
            disabled: !insertGroups.flat().length || !editable || covered,
          }}
          undo={undo}
          redo={redo}
          own={dataModel ? { show: <BarOwn command={model} />, entries: [[model]] } : undefined}
          claude={{
            ask,
            undo: undoClaude,
            ...(review && {
              mode: {
                value: state.mode,
                says: MODES,
                disabled: !editable,
                onChange: review.setMode,
              },
            }),
            ...(state.hears !== undefined && { hears: { listening: state.hears } }),
          }}
          review={{
            suggestions: suggestions.length,
            comments: openThreads,
            news: unread.length > 0,
            open: reviewOpen,
            panel: REVIEW,
            toggle: toggleReview,
            groups: [through, together, takesIn],
            ...(review && {
              state: { value: state.standing, disabled: !editable, onChange: review.setStanding },
            }),
          }}
          view={[views]}
          commandMenu={commandMenu}
          shortcuts={shortcuts}
          exports={{ groups: [exports], disabled: !exports.length }}
          saved={{ state: saving, word: SAVED[saving] }}
        />
        <ConnectionNoticeSlot>
          {connection === 'offline' && (
            <ConnectionNotice tone="offline">
              The canvas has stopped. Your dashboard stays here, and is saved once it is back.
            </ConnectionNotice>
          )}
        </ConnectionNoticeSlot>
        <CanvasBody>
          {left && !pagesOver && (
            <Rail side="left" label="Pages of the dashboard">
              {left}
            </Rail>
          )}
          {left && pagesOver && (
            <SidePanel
              id={PAGES}
              className="db-side-left"
              mode="panel"
              title="Pages"
              open={pagesOpen}
              onClose={() => setPagesOpen(false)}
            >
              {left}
            </SidePanel>
          )}
          <ContextMenu
            label={selected ? selected.name : (page?.title ?? title)}
            groups={pressed}
            disabled={covered}
            onOpen={onPress}
          >
            <main id="dc-page" ref={main} tabIndex={-1} className="db-main">
              <h1 className="dc-sr-only">{page ? `${title}, ${page.title}` : title}</h1>
              {showsModel ? (
                dataModel!.content(inside)
              ) : looking ? (
                <EarlierVersion
                  version={looking.version}
                  looked={looking.looked}
                  page={earlier?.id ?? ''}
                  onBack={backToNow}
                  onRestore={async () => {
                    await versions!.restore(looking.version.id);
                    backToNow();
                    setSaid('Restored. Undo brings back what was here.');
                  }}
                  onFailed={failed}
                />
              ) : (
                <>
                  {versions?.draftOf && (
                    <ExplorationBar actions={versions} of={versions.draftOf} onFailed={failed} />
                  )}
                  {children?.(inside)}
                  {isEmpty && (
                    <FirstSteps
                      where="instead"
                      title="What should this page show?"
                      commands={[
                        ...(review ? [ask] : []),
                        ...(props.firsts ?? []).map((first) => ({
                          ...first,
                          run: () => {
                            if (pagesOver) setPagesOpen(true);
                            first.run();
                          },
                        })),
                        ...inserts,
                      ].slice(0, 4)}
                    >
                      {!review && `Tell ${AI} in the chat what this dashboard should show.`}
                    </FirstSteps>
                  )}
                </>
              )}
            </main>
          </ContextMenu>
          {review && (
            <SidePanel
              id={REVIEW}
              className="db-side"
              mode="panel"
              title="Suggestions and comments"
              open={reviewOpen}
              onClose={() => setReviewOpen(false)}
            >
              <Review
                state={state}
                actions={review}
                active={active}
                draft={draft}
                words={words}
                nameOf={nameOf}
                onActive={setActive}
                onDraft={setDraft}
                onShow={show}
                onSettle={settle}
                tried={tried?.id ?? null}
                onTry={(id) => {
                  setTries(id);
                  if (!id) return;
                  setActive(id);
                  const moved = suggestions.find((one) => one.id === id);
                  const [widget] = moved ? movesIn(moved).keys() : [];
                  if (widget) show({ widget }, true);
                }}
              />
            </SidePanel>
          )}
          {versions && (
            <SidePanel
              id={VERSIONS}
              className="db-side"
              mode="panel"
              title="Version history"
              open={over === 'versions'}
              onClose={() => closeOver('versions')}
            >
              {over === 'versions' && (
                <VersionHistory
                  actions={versions}
                  shown={looking?.version.id ?? null}
                  onSay={setSaid}
                  onShow={(version, looked) => {
                    setModelOpen.current(false);
                    setLookPage(null);
                    setLooking({ version, looked });
                  }}
                  onFailed={failed}
                />
              )}
            </SidePanel>
          )}
          {versions && (
            <SidePanel
              id={EXPLORATIONS}
              className="db-side"
              mode="panel"
              title="Explorations"
              open={over === 'explorations'}
              onClose={() => closeOver('explorations')}
            >
              {over === 'explorations' && (
                <Explorations
                  actions={versions}
                  nameOf={nameOf}
                  onSay={setSaid}
                  onFailed={failed}
                />
              )}
            </SidePanel>
          )}
          <SidePanel
            id={DETAILS}
            className="db-side"
            mode="panel"
            title={panel?.title ?? selected?.about ?? selected?.name ?? 'Details'}
            closeLabel="Close details"
            open={detailsOpen}
            onClose={() => {
              if (closeAsked) closeAsked();
              else if (panelOver) setDetailsOver(false);
              else setWantsDetails(false);
            }}
          >
            {panel ? panel.content(inside) : selected?.details}
          </SidePanel>
        </CanvasBody>
        {pagesOver && list && !pagesOpen && (
          <section className="db-toggle-left" aria-label="Open the pages">
            <PanelToggle
              label="Pages"
              icon={<Files size={16} aria-hidden="true" />}
              expanded={false}
              controls={PAGES}
              onClick={() => setPagesOpen(true)}
            />
          </section>
        )}
        {panelOver && hasDetails && !detailsOpen && !over && (
          <section className="db-over" aria-label="Open the details">
            <PanelToggle
              label="Details"
              icon={<SlidersHorizontal size={16} aria-hidden="true" />}
              expanded={false}
              controls={DETAILS}
              onClick={() => setDetailsOver(true)}
            />
          </section>
        )}
        {suggestions.length > 0 && !replaced && (
          <section className="db-over" aria-label="Go through the suggestions">
            <ReviewBar
              count={
                (at >= 0 && suggestions.length > 1 ? `${at + 1} of ` : '') +
                many(suggestions.length, 'suggestion')
              }
              onPrevious={() => step(-1)}
              onNext={() => step(1)}
              previousShortcut={REVIEW_KEYS.previous}
              nextShortcut={REVIEW_KEYS.next}
            >
              <Button size="sm" disabled={!fitting.length} onClick={() => settle(fitting, true)}>
                {fitting.length > 1 ? `Accept all ${fitting.length}` : 'Accept'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => settle(ids, false)}>
                {ids.length > 1 ? `Reject all ${ids.length}` : 'Reject'}
              </Button>
            </ReviewBar>
          </section>
        )}
        <ExportCard phase={exporting.phase} onClose={exporting.close} onLost={toContent} />
        {before?.before?.({
          make: (make) => {
            setAsking(null);
            exporting.start(before.what, make);
          },
          close: () => setAsking(null),
        })}
        <StatusBarShell>
          <ClaudeStatus status={state.claude?.status} />
          <StatusGroup>
            <span role="status">{said}</span>
            {page && !replaced && pages!.length > 1 && (
              <span>
                Page {pages!.indexOf(page) + 1} of {pages!.length}
              </span>
            )}
          </StatusGroup>
        </StatusBarShell>
      </CanvasShell>
      <CommandMenu
        commands={commands}
        more={props.found ?? []}
        files={projectFiles}
        open={menu === 'commands'}
        onOpenChange={(open) => setMenu(open ? 'commands' : null)}
        otherwise={(typed) =>
          review
            ? {
                ...ask,
                keys: '',
                title: `Ask ${AI}: “${typed}”`,
                run: () => talkTo(true, here, typed),
              }
            : null
        }
      />
      <ShortcutSheet
        commands={[...commands, commandMenu]}
        more={moreKeys}
        open={menu === 'keys'}
        onOpenChange={(open) => setMenu(open ? 'keys' : null)}
      />
    </PageMenu>
  );
}
