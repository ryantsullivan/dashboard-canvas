// What waits for the person, where it belongs on the page: a comment on its widget, and what a suggestion would
// change there. New widgets and new places show as an outline. Each opens its card in the review.
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { Place } from '@dashboard-canvas/board';
import { ChangePreview, authorName } from '@canvas/design';
import { MessageSquare } from '@canvas/design/icons';
import type { Change, State, Suggestion } from './dashboard';
import { canAccept, changeWords, many, newPlace, wordsOf } from './review';

interface Suggested {
  id: string;
  author: string;
  claude: boolean;
  change: Change;
}

interface Waiting {
  /** What is suggested for a widget, by its id. */
  suggested: Map<string, Suggested[]>;
  /** The open threads on a widget, by its id. */
  threads: Map<string, string[]>;
  /** The suggestion or thread that the person is on. */
  active: string | null;
  open: (id: string) => void;
}

const WaitingContext = createContext<Waiting | null>(null);

/** What can still be accepted, one for each change. */
const changesIn = (suggestions: Suggestion[]): Suggested[] =>
  suggestions.filter(canAccept).flatMap(({ id, author, changes, stale = [] }) =>
    changes
      .filter((_, at) => !stale.includes(at))
      .map((change) => ({
        id,
        author: authorName(author),
        claude: author.kind === 'claude',
        change,
      })),
  );

function group<T>(all: T[], by: (one: T) => string | undefined): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const one of all) {
    const key = by(one);
    if (key) out.set(key, [...(out.get(key) ?? []), one]);
  }
  return out;
}

/** Whether something is suggested for a page that nothing is on yet. */
export const suggestsOn = (suggestions: Suggestion[], page: string | null): boolean =>
  changesIn(suggestions).some(({ change }) => isNewOn(change, page));

const isNewOn = ({ part, field, before, after }: Change, page: string | null): boolean =>
  part.startsWith('widgets/') &&
  field === undefined &&
  before === undefined &&
  (after as { page?: unknown } | undefined)?.page === page;

export function OnPage({
  state,
  page,
  widgets,
  nameOf,
  active,
  tried,
  onOpen,
  children,
}: {
  state: Pick<State, 'suggestions' | 'threads'>;
  page: string;
  /** The ids of the widgets on the page. */
  widgets: string[];
  nameOf: (widget: string) => string;
  active: string | null;
  /** The suggestion whose places the widgets have now, so that these need no outline. */
  tried?: string;
  onOpen: (id: string) => void;
  children: ReactNode;
}) {
  const latest = useRef(onOpen);
  latest.current = onOpen;
  const open = useCallback((id: string) => latest.current(id), []);
  // The lists are new after every change of the document, and would draw every widget again.
  const now = JSON.stringify([
    changesIn(state.suggestions),
    state.threads
      .filter(({ status, anchor }) => status === 'open' && anchor.widget)
      .map(({ id, anchor }) => ({ id, widget: anchor.widget })),
  ]);
  const { suggested, threads } = useMemo(() => {
    const [changes, open] = JSON.parse(now) as [Suggested[], { id: string; widget: string }[]];
    const onWidgets = group(open, ({ widget }) => widget);
    return {
      suggested: group(changes, ({ change }) => change.part.split('widgets/')[1]),
      threads: new Map([...onWidgets].map(([widget, all]) => [widget, all.map(({ id }) => id)])),
    };
  }, [now]);
  const value = useMemo(
    () => ({ suggested, threads, active, open }),
    [suggested, threads, active, open],
  );
  const here = new Set(widgets);
  // Outlines of several widgets would lie over each other. The review shows the page that way instead.
  const moves = group(
    [...suggested.values()].flat().filter(({ change }) => change.field === 'place'),
    ({ id }) => id,
  );
  const isOutlined = ({ id, change }: Suggested, widget: string) =>
    change.field === 'place'
      ? here.has(widget) && id !== tried && moves.get(id)!.length === 1
      : isNewOn(change, page);
  const outlines = [...suggested].flatMap(([widget, all]) =>
    all.filter((one) => newPlace(one.change) && isOutlined(one, widget)),
  );
  return (
    <WaitingContext value={value}>
      {children}
      <Outlines all={outlines} nameOf={nameOf} active={active} open={open} />
    </WaitingContext>
  );
}

export const placeStyle = ({ x, y, w, h }: Place): CSSProperties =>
  ({ '--x': x, '--y': y, '--w': w, '--h': h }) as CSSProperties;

function Outlines({
  all,
  nameOf,
  active,
  open,
}: {
  all: Suggested[];
  nameOf: (widget: string) => string;
  active: string | null;
  open: (id: string) => void;
}) {
  // They lie on the board, and are none of its widgets.
  const [board, setBoard] = useState<Element | null>(null);
  useLayoutEffect(() => setBoard(document.querySelector('.db-board')), []);
  return (
    board &&
    createPortal(
      all.map((one) => {
        const { id, change } = one;
        const isNew = change.field === undefined;
        const { title, sentence, words } = (isNew ? change.after : {}) as Record<string, string>;
        return (
          <div
            key={`${id} ${change.part}`}
            className="db-placed db-outline"
            style={placeStyle(newPlace(change)!)}
            data-active={active === id || undefined}
            data-suggestion={id}
          >
            {isNew && (
              <div className="db-shown">
                {title && <h2>{title}</h2>}
                {sentence && <p>{sentence}</p>}
                {words && <p className="db-words">{words}</p>}
              </div>
            )}
            <Chip
              one={one}
              name={isNew ? undefined : nameOf(change.part.slice('widgets/'.length))}
              open={open}
            />
          </div>
        );
      }),
      board,
    )
  );
}

/** Who suggests it, and what where the widget itself does not show that. A new place says which widget comes there. */
function Chip({ one, name, open }: { one: Suggested; name?: string; open: (id: string) => void }) {
  const { id, author, claude, change } = one;
  const what = changeWords(change);
  return (
    <button
      type="button"
      className="db-chip"
      data-claude={claude || undefined}
      aria-label={`Suggestion from ${author}: ${name ? `${name}, ` : ''}${what}`}
      onClick={() => open(id)}
    >
      {name
        ? [claude && author, name].filter(Boolean).join(': ')
        : [author, !SHOWN.includes(change.field ?? '') && what].filter(Boolean).join(': ')}
    </button>
  );
}

/** The fields that the page shows as they would be. */
const SHOWN = ['title', 'sentence', 'words', 'place'];

/** What waits on one widget. It lies over its corner. */
export function Waits({ id }: { id: string }) {
  const waiting = useContext(WaitingContext);
  const suggested = waiting?.suggested.get(id) ?? [];
  const threads = waiting?.threads.get(id) ?? [];
  if (!waiting || (!suggested.length && !threads.length)) return null;
  // One for each suggestion, however much of the widget it changes.
  const each = [...group(suggested, (one) => one.id).values()].map((all) => all[0]!);
  return (
    <div
      className="db-waits"
      data-suggested={suggested.length > 0 || undefined}
      data-active={suggested.some((one) => one.id === waiting.active) || undefined}
    >
      {each.map((one) => (
        <Chip key={one.id} one={one} open={waiting.open} />
      ))}
      {threads.length > 0 && (
        <button
          type="button"
          className="db-chip"
          aria-label={many(threads.length, 'comment')}
          onClick={() => waiting.open(threads[0]!)}
        >
          <MessageSquare size={12} aria-hidden="true" />
          {threads.length}
        </button>
      )}
    </div>
  );
}

const removes = ({ field, after }: Change) => field === undefined && after === undefined;

/** Whether somebody suggests to take the widget away. */
export const useGoes = (id: string): boolean =>
  !!useContext(WaitingContext)
    ?.suggested.get(id)
    ?.some(({ change }) => removes(change));

const useChange = (id: string, field: string): Change | undefined =>
  useContext(WaitingContext)
    ?.suggested.get(id)
    ?.find((one) => one.change.field === field)?.change;

/** The same where the text itself does not show, such as the sentence of a number. */
export function IfSuggested({ id, field }: { id: string; field: string }) {
  if (!useChange(id, field)) return null;
  return (
    <p>
      <AsSuggested id={id} field={field}>
        {null}
      </AsSuggested>
    </p>
  );
}

/** A text of a widget as a suggestion would change it, or as it is. */
export function AsSuggested({
  id,
  field,
  children,
}: {
  id: string;
  field: string;
  children: ReactNode;
}) {
  const change = useChange(id, field);
  if (!change) return children;
  return <ChangePreview deleted={wordsOf(change.before)} inserted={wordsOf(change.after)} />;
}
