// The version history, and explorations: copies to try something on, which the files call drafts. All of it is
// here, on `VersionActions` alone. The frame opens the panels, and shows an earlier version in place of the page.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, IconButton } from '@canvas/design';
import { Trash2 } from '@canvas/design/icons';
import type { Kept, Looked, Place, Used, Version, VersionActions } from './dashboard';
import { placeStyle } from './OnPage';
import { useMinute } from './ReviewPanel';
import { ago, many } from './review';
import { WidgetContent } from './Widget';

interface About {
  actions: VersionActions;
  onFailed: (problem: unknown) => void;
}

/** Runs one thing at a time, and says what went wrong. */
function useBusy(onFailed: About['onFailed']) {
  const [busy, setBusy] = useState(false);
  const run = (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    work()
      .catch(onFailed)
      .finally(() => setBusy(false));
  };
  return { busy, run };
}

/** What there is, read again with `read`. */
function useKept({ actions, onFailed }: About) {
  const [kept, setKept] = useState<Kept | null>(null);
  const failed = useRef(onFailed);
  failed.current = onFailed;
  const read = useCallback(
    () => actions.list().then(setKept, (problem) => failed.current(problem)),
    [actions],
  );
  useEffect(() => void read(), [read]);
  return { kept, read };
}

/** The keys go to a panel that was opened, once the menu that opened it has let go of them. */
function useKeysIn(asked = true) {
  const box = useRef<HTMLDivElement>(null);
  const first = useRef(asked);
  useEffect(() => {
    if (!first.current) return;
    const later = setTimeout(() => {
      const panel = box.current;
      // Unless the person went on already.
      if (panel?.contains(document.activeElement) || document.querySelector('.db-earlier')) return;
      panel?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true });
    }, 50);
    return () => clearTimeout(later);
  }, []);
  return box;
}

/** Over the page: what it is, and the ways on. */
function Bar({ label, children, about }: { label: string; about: ReactNode; children: ReactNode }) {
  return (
    <section className="db-strip" aria-label={label}>
      <p>{about}</p>
      {children}
    </section>
  );
}

export function ExplorationBar({ actions, of, onFailed }: About & { of: string }) {
  const { busy, run } = useBusy(onFailed);
  return (
    <Bar label="Exploration" about="This is an exploration.">
      <Button size="sm" variant="ghost" onClick={() => actions.open(of)}>
        Back to the dashboard
      </Button>
      <Button
        size="sm"
        disabled={busy}
        onClick={() => run(async () => actions.open(await actions.use()))}
      >
        Use this
      </Button>
    </Bar>
  );
}

/** A name, and the one thing to do with it. */
function NameForm({
  label,
  action,
  busy,
  onName,
}: {
  label: string;
  action: string;
  busy: boolean;
  /** The field is emptied once this is done. */
  onName: (name: string, done: () => void) => void;
}) {
  const [name, setName] = useState('');
  const typed = name.trim();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (typed) onName(typed, () => setName(''));
      }}
    >
      <input
        className="dc-field"
        aria-label={label}
        placeholder="Name"
        maxLength={200}
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
      />
      <Button type="submit" size="sm" variant="secondary" disabled={busy || !typed}>
        {action}
      </Button>
    </form>
  );
}

const titleOf = (version: Version) => version.name || ago(version.createdAt);

export function VersionHistory({
  actions,
  shown,
  onSay,
  onShow,
  onFailed,
}: About & {
  /** The id of the version that is in place of the page. */
  shown: string | null;
  onSay: (words: string) => void;
  onShow: (version: Version, looked: Looked) => void;
}) {
  const { kept, read } = useKept({ actions, onFailed });
  const { busy, run } = useBusy(onFailed);
  const box = useKeysIn();
  useMinute();
  // A restore keeps what was there.
  const was = useRef(shown);
  useEffect(() => {
    if (was.current && !shown) void read();
    was.current = shown;
  }, [shown, read]);
  return (
    <div className="db-versions" ref={box}>
      <NameForm
        label="Name of the version"
        action="Keep this version"
        busy={busy}
        onName={(name, done) =>
          run(async () => {
            await actions.keep(name);
            done();
            onSay('Version kept.');
            await read();
          })
        }
      />
      {kept && !kept.versions.length && (
        <p className="db-quiet">There are none yet. They are also kept as you work.</p>
      )}
      <ul>
        {kept?.versions.map((one) => (
          <li key={one.id}>
            <button
              type="button"
              className="db-version"
              aria-pressed={shown === one.id}
              disabled={busy}
              onClick={() => run(async () => onShow(one, await actions.look(one.id)))}
            >
              {one.name && <span>{one.name}</span>}
              <time dateTime={one.createdAt}>{ago(one.createdAt)}</time>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const SINCE = { changed: 'Changed since', deleted: 'Deleted since' } as const;

/** An earlier version in place of the page, to look at and not to change. */
export function EarlierVersion({
  version,
  looked,
  page,
  onBack,
  onRestore,
  onFailed,
}: {
  version: Version;
  looked: Looked;
  page: string;
  onBack: () => void;
  onRestore: () => Promise<void>;
  onFailed: About['onFailed'];
}) {
  const { busy, run } = useBusy(onFailed);
  const view = useRef<HTMLDivElement>(null);
  const { id } = version;
  // The keys go to it, so that they scroll it and Escape leaves it.
  useEffect(() => view.current?.focus({ preventScroll: true }), [id]);
  const widgets = looked.widgets.filter((one) => one.page === page);
  const differs = looked.widgets.filter((one) => one.since).length + looked.added;
  const rows = Math.max(0, ...widgets.map(({ place }) => place.y + place.h));
  return (
    <div
      className="db-earlier"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onBack();
      }}
    >
      <Bar
        label="Earlier version"
        about={
          <>
            <strong>{titleOf(version)}</strong>{' '}
            {differs ? `${many(differs, 'widget')} changed since` : 'Same widgets as now'}
          </>
        }
      >
        <Button size="sm" variant="ghost" onClick={onBack}>
          Back to now
        </Button>
        <Button size="sm" disabled={busy} onClick={() => run(onRestore)}>
          Restore
        </Button>
      </Bar>
      <div
        ref={view}
        className="db-earlier-view"
        tabIndex={0}
        role="group"
        aria-label={`${titleOf(version)}, read only`}
      >
        <div className="db-earlier-page" style={{ height: `${rows * 16 + 12}px` }}>
          {widgets.map((one) => (
            <div
              key={one.id}
              className="db-placed db-earlier-widget"
              data-free={one.place.free || undefined}
              style={{ ...placeStyle(one.place), zIndex: one.place.free ? 1 : undefined }}
              data-since={one.since ?? undefined}
            >
              <WidgetContent widget={one} />
              {one.since && (
                <div className="db-waits">
                  <span className="db-chip">{SINCE[one.since]}</span>
                </div>
              )}
            </div>
          ))}
          {!widgets.length && <p className="db-quiet">Nothing was on this page.</p>}
        </div>
      </div>
    </div>
  );
}

const FIELDS: Record<string, string> = { place: 'place', words: 'words', title: 'title' };

/** "Revenue (title)", for something that both an exploration and the dashboard had changed. */
function bothName(one: string, nameOf: (place: Place) => string | null): string {
  const [part = '', field = ''] = one.split(' ');
  const [kind, id] = part.split('/');
  const place = !id ? {} : kind === 'pages' ? { page: id } : { widget: id };
  const name = nameOf(place) ?? 'Something that is gone';
  return field ? `${name} (${FIELDS[field] ?? 'settings'})` : name;
}

export function Explorations({
  actions,
  nameOf,
  onSay,
  onFailed,
}: About & { nameOf: (place: Place) => string | null; onSay: (words: string) => void }) {
  const { kept, read } = useKept({ actions, onFailed });
  const { busy, run } = useBusy(onFailed);
  /** The one that was put into the dashboard right before this page opened. */
  const [used, setUsed] = useState<Used | null>(actions.used);
  const box = useKeysIn(!used);
  useEffect(() => {
    // It is about how the page opened, and says so once.
    actions.used = null;
  }, [actions]);
  const toStart = () => box.current?.querySelector<HTMLElement>('input, button')?.focus();
  return (
    <div className="db-versions" ref={box}>
      {used && (
        <section aria-label="Last change">
          <p role="status">The exploration is in the dashboard.</p>
          {used.both.length > 0 && (
            <p className="db-quiet">
              Changed in both, so the exploration’s stands:{' '}
              {used.both.map((one) => bothName(one, nameOf)).join(', ')}.
            </p>
          )}
          <div>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await actions.restore(used.before);
                  setUsed(null);
                  onSay('Taken back.');
                  toStart();
                })
              }
            >
              Take it back
            </Button>
          </div>
        </section>
      )}
      <p className="db-quiet">Try something on a copy. Your dashboard stays as it is.</p>
      {actions.draftOf === null && (
        <NameForm
          label="Name of the exploration"
          action="Start"
          busy={busy}
          onName={(name) => run(async () => actions.open(await actions.begin(name)))}
        />
      )}
      {!!kept?.drafts.length && (
        <ul>
          {kept.drafts.map(({ path, title }) => (
            <li key={path}>
              <button type="button" className="db-version" onClick={() => actions.open(path)}>
                <span>{title}</span>
              </button>
              <IconButton
                size="sm"
                label={`Delete ${title}`}
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await actions.drop(path);
                    onSay('Exploration deleted. All files can bring it back.');
                    toStart();
                    await read();
                  })
                }
              >
                <Trash2 size={16} aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
