// An open dashboard: the page's copy of its document, and the WebSocket to the engine
// (`/ws?doc=dashboard:<path>`, the y-websocket protocol). `docs/FORMAT.md` says what is in the document.
//
// A lost connection goes on with the same document while the engine still has it open. An engine that opened it
// anew says so by closing with 4409. Its document cannot be merged with the page's, as everything would be there
// twice, so the page then takes the new one, and `carry` puts back what the person did meanwhile.
import { asksAi, type ClaudeMode, type ReviewState } from '@canvas/design';
import type { ModelEdit, ModelView } from '@canvas/design/model';
import type { DataFile } from '@dashboard-canvas/metrics';
import * as decoding from 'lib0/decoding';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { carry, same, type Content } from './carry';
import {
  NOTHING_YET,
  WHOLE,
  type Change,
  type Comment,
  type Dashboard,
  type Page,
  type PageActions,
  type Place,
  type ReviewActions,
  type VersionActions,
  type Version,
  type Kept,
  type Looked,
  type Used,
  type State,
  type Suggestion,
  type Thread,
} from './dashboard';
import { flat, isStale, keptHere } from './review';
import { PageWidgets, nameOf, shownOf } from './widgets';

/** What the engine says of a dashboard before it is opened. */
export interface Described {
  title: string;
  /** An engine that saves pages, comments and suggestions says which drafts there are. */
  drafts?: Kept['drafts'];
  /** The dashboard that this one is a draft of. */
  draftOf?: string | null;
  /** The person's name for others who read their comments. */
  person?: string;
}

/** The longest wait before the page tries to connect again, in milliseconds. */
const MAX_WAIT = 4000;
/** An engine with nothing to say is silent, and y-websocket takes half a minute of that for a lost connection. */
const ASK_AGAIN = 10_000;
/** The longest wait for what the engine did to show here, in milliseconds. */
const ARRIVES = 1000;
/** The kind of message that says whether everything is in the files. */
const SAVES = 100;
/** Marks the changes that the person made here, which are the ones that undo takes back. */
const MINE = Symbol('mine');

/** Under this, a step of undo has what takes a change of the metrics back. */
const MODEL = 'model';

const DASHBOARD = 'dashboard';
/** The root maps that people change. The engine settles suggestions, and undo brings one back. */
const ROOTS = [DASHBOARD, 'pages', 'widgets', 'comments'];
const LOST =
  'Someone changed the same thing while the canvas was stopped. Their change stays, and yours was left out.';

type Fields = Y.Map<unknown>;
type Stack = 'undoStack' | 'redoStack';
/** Nothing was done, as the engine is not there. It can still be done later. */
class Stopped extends Error {}
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
export const newId = (kind: string): string =>
  `${kind}-${[...crypto.getRandomValues(new Uint8Array(6))].map((n) => n.toString(16).padStart(2, '0')).join('')}`;

const contentOf = (doc: Y.Doc): Content =>
  Object.fromEntries(ROOTS.map((root) => [root, doc.getMap(root).toJSON()]));

const orderOf = (page: Fields): number => {
  const order = page.get('order');
  return typeof order === 'number' ? order : Infinity;
};

const mapsIn = (doc: Y.Doc, root: string): [string, Fields][] =>
  [...doc.getMap(root).entries()].filter(
    (entry): entry is [string, Fields] => entry[1] instanceof Y.Map,
  );

const pageOf = (id: string, page: Fields): Page => {
  const about = text(page.get('about')).trim();
  return { id, title: text(page.get('title')) || id, ...(about && { about }) };
};
const pagesIn = (doc: Y.Doc): [string, Fields][] =>
  mapsIn(doc, 'pages').sort(([a, x], [b, y]) => {
    const [first, second] = [orderOf(x), orderOf(y)];
    return first === second ? (a < b ? -1 : 1) : first - second;
  });

function threadsIn(doc: Y.Doc, mine: string[]): Thread[] {
  return mapsIn(doc, 'comments')
    .map(([id, thread]): Thread => {
      const comments = [...thread.entries()]
        .filter(([key]) => key.startsWith('comments.'))
        .map(([key, value]): Comment => {
          const comment = { ...(value as Comment), id: key.slice('comments.'.length) };
          const isMine = mine.includes(comment.id);
          return isMine ? { ...comment, author: { ...comment.author, name: 'You' } } : comment;
        })
        .sort(
          (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : 1),
        );
      const anchor = (thread.get('anchor') ?? {}) as Place;
      return {
        id,
        anchor,
        status: thread.get('status') === 'resolved' ? 'resolved' : 'open',
        comments,
      };
    })
    .filter((thread) => thread.comments.length > 0)
    .sort((a, b) => Date.parse(a.comments[0]!.createdAt) - Date.parse(b.comments[0]!.createdAt));
}

/** The part that a change is about, as it is now. */
function partOf(doc: Y.Doc, { part }: Change): unknown {
  const [root, id] = String(part).split('/');
  if (id === undefined) return doc.getMap(DASHBOARD).toJSON();
  const found = root === 'pages' || root === 'widgets' ? doc.getMap(root).get(id) : undefined;
  return found instanceof Y.Map ? found.toJSON() : undefined;
}

function suggestionsIn(doc: Y.Doc): Suggestion[] {
  return mapsIn(doc, 'suggestions')
    .map(([id, one]) => ({ ...(one.toJSON() as Omit<Suggestion, 'id'>), id }))
    .filter((one) => Array.isArray(one.changes) && !!one.author)
    .map((one) => ({
      ...one,
      stale: one.changes.flatMap((change, at) =>
        isStale(change, partOf(doc, change)) ? [at] : [],
      ),
    }))
    .sort(
      (a, b) =>
        Date.parse(a.createdAt ?? '') - Date.parse(b.createdAt ?? '') || (a.id < b.id ? -1 : 1),
    );
}

/** An earlier version for the page, with what became of each widget since. */
function lookedAt({ parts }: Record<string, unknown>, doc: Y.Doc): Looked {
  const all = Object.entries(parts as Record<string, Record<string, unknown>>).map(
    ([part, fields]) => [...part.split('/'), fields] as [string, string, Record<string, unknown>],
  );
  const of = (kind: string) => all.filter(([is]) => is === kind);
  const order = (fields: Record<string, unknown>) =>
    typeof fields.order === 'number' ? fields.order : Infinity;
  const now = doc.getMap('widgets');
  return {
    pages: of('pages')
      .sort(([, a, x], [, b, y]) => order(x) - order(y) || (a < b ? -1 : 1))
      .map(([, id, fields]) => ({ id, title: text(fields.title) || id })),
    widgets: of('widgets').map(([, id, fields]) => {
      const is = now.get(id);
      const { page, ...rest } = fields;
      const since = !(is instanceof Y.Map)
        ? 'deleted'
        : same(flat(fields), flat(is.toJSON()))
          ? null
          : 'changed';
      return { ...shownOf(id, rest), page: text(page), since };
    }),
    added: [...now.keys()].filter((id) => !(`widgets/${id}` in (parts as object))).length,
  };
}

/** What the engine shares of Claude: where it is at work, and whether it hears what is asked here. */
export function claudeIn(
  states: Iterable<Record<string, unknown>>,
): Pick<State, 'claude' | 'hears' | 'seen' | 'canUndoClaude'> {
  for (const { claude, hears, seen, undo } of states) {
    if (typeof hears !== 'boolean') continue;
    const { status, page, widget } = (claude ?? {}) as Record<string, unknown>;
    const place = {
      ...(typeof page === 'string' && { page }),
      ...(typeof widget === 'string' && { widget }),
    };
    return {
      claude: typeof status === 'string' ? { status, place } : null,
      hears,
      seen: Array.isArray(seen) ? seen.filter((id) => typeof id === 'string') : [],
      canUndoClaude: typeof undo === 'number' && undo > 0,
    };
  }
  return { claude: null, hears: undefined, seen: [], canUndoClaude: false };
}

/** What a draft brought, from its own page to that of the dashboard, which opens next in this tab. */
const usedHere = {
  key: (path: string) => `dashboard:used:${path}`,
  keep(path: string, used: Used): void {
    try {
      sessionStorage.setItem(usedHere.key(path), JSON.stringify(used));
    } catch {
      // Without storage the list of versions still has the one before the draft.
    }
  },
  take(path: string): Used | null {
    try {
      const kept = sessionStorage.getItem(usedHere.key(path));
      sessionStorage.removeItem(usedHere.key(path));
      return kept ? (JSON.parse(kept) as Used) : null;
    } catch {
      return null;
    }
  },
};

export class LiveDashboard implements Dashboard {
  private doc!: Y.Doc;
  private provider!: WebsocketProvider;
  private history!: Y.UndoManager;
  private state: State;
  private readonly listeners = new Set<() => void>();
  /** Everything as it was when it was last known to be in the files. */
  private agreed: Content | null = null;
  /** Everything as the page had it, when the engine opened the dashboard anew. */
  private left: Content | null = null;
  /** The document that shows: the last one that came whole. */
  private shown = new Y.Doc();
  private version = 0;
  /** What the steps that are one step of undo have in common, as when an arrow key is pressed again and again. */
  private run: string | undefined;
  readonly pages?: PageActions;
  readonly review?: ReviewActions;
  readonly versions?: VersionActions;

  constructor(
    readonly path: string,
    private readonly described: Described = { title: '' },
  ) {
    this.state = { ...NOTHING_YET, title: described.title };
    if (described.drafts) {
      this.pages = this.pageActions();
      this.review = this.reviewActions();
      this.versions = this.versionActions();
    }
    this.connect();
  }

  private connect(): void {
    const doc = new Y.Doc();
    const history = new Y.UndoManager(
      [DASHBOARD, 'pages', 'widgets', 'suggestions'].map((root) => doc.getMap(root)),
      { trackedOrigins: new Set([MINE]), captureTimeout: 0 },
    );
    const base = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
    // y-websocket asks for `${base}/${room}?params`, so the room is the route.
    const provider = new WebsocketProvider(base, 'ws', doc, {
      params: { doc: `dashboard:${this.path}`, saves: '1' },
      maxBackoffTime: MAX_WAIT,
      resyncInterval: ASK_AGAIN,
      disableBc: true,
    });
    this.doc = doc;
    this.history = history;
    this.provider = provider;
    /** Whether the whole document came once. Until then, what was there before stays on the page. */
    let whole = false;
    const { awareness } = provider;
    awareness.setLocalState({ user: { name: 'You', kind: 'person' } });
    awareness.on('change', () => {
      const states = [...awareness.getStates().values()];
      this.set(claudeIn(states));
      const engine = states.find(({ hears }) => typeof hears === 'boolean');
      if (engine) this.onData?.(typeof engine.data === 'string' ? engine.data : null);
    });

    provider.messageHandlers[SAVES] = (_encoder, decoder) => {
      const saved = decoding.readVarUint8Array(decoder)[0] === 1;
      if (saved && whole) this.agreed = contentOf(doc);
      this.set({ saved });
    };
    provider.on('sync', (synced: boolean) => {
      if (!synced) return;
      const life = doc.getMap('engine').get('life');
      if (typeof life === 'string') provider.params.life = life;
      whole = true;
      this.agreed ??= contentOf(doc);
      this.shown = doc;
      this.version++;
      this.putBack();
      this.set({ connection: 'connected', ...this.read() });
    });
    provider.on('status', ({ status }: { status: string }) => {
      if (status !== 'disconnected' || !whole) return;
      this.set({ connection: 'offline', saved: false, claude: null, hears: false });
    });
    provider.on('closed', () => {
      if (whole) this.left ??= contentOf(doc);
      history.destroy();
      provider.destroy();
      doc.destroy();
      this.connect();
    });
    doc.on('update', (_update: Uint8Array, origin: unknown) => {
      if (!whole) return;
      this.version++;
      this.set({ ...this.read(), ...(origin !== provider && { saved: false }) });
    });
    for (const event of ['stack-item-added', 'stack-item-popped', 'stack-cleared'] as const)
      history.on(event, this.steps);
    this.steps();
  }

  /** What was done while the engine was away goes in, unless somebody else changed the same thing meanwhile. */
  private putBack(): void {
    const { doc, left, agreed } = this;
    this.left = null;
    if (!left || !agreed) return;
    const { edits, lost } = carry(agreed, left, contentOf(doc), DASHBOARD);
    if (edits.length)
      this.change(() => {
        for (const { root, key, field, value } of edits) {
          const map = doc.getMap(root);
          const at = field === undefined ? map : (map.get(key) as Fields);
          const name = field ?? key;
          if (value === undefined) at.delete(name);
          else if (field === undefined && root !== DASHBOARD)
            map.set(key, new Y.Map(Object.entries(value as object)));
          else at.set(name, value);
        }
      });
    if (lost) this.set({ notice: LOST });
  }

  private read(): Partial<State> {
    const { doc } = this;
    const fields = doc.getMap(DASHBOARD);
    const [title, mode, state] = [fields.get('title'), fields.get('mode'), fields.get('state')];
    const base = { title: text(title) || this.path };
    if (!this.pages) return base;
    return {
      ...base,
      empty: doc.getMap('widgets').size === 0,
      pages: pagesIn(doc).map(([id, page]) => pageOf(id, page)),
      threads: threadsIn(doc, keptHere.read('mine', this.path)),
      suggestions: suggestionsIn(doc),
      mode: mode === 'suggest' || mode === 'direct' ? mode : 'auto',
      standing: state === 'review' ? 'in-review' : state === 'approved' ? 'approved' : 'draft',
    };
  }

  /** Changes the document as one step of undo. */
  private change<T>(work: () => T, title?: string, run?: string): T {
    // A long enough wait makes it one with the step before.
    this.history.captureTimeout = run !== undefined && run === this.run ? Infinity : 0;
    this.run = run;
    const done = this.doc.transact(work, MINE);
    if (title) this.history.undoStack.at(-1)?.meta.set('title', title);
    return done;
  }

  /**
   * What the engine does here because the person said so, as one step of undo. It comes back as a change from the
   * connection, which undo leaves alone at any other time. `came` says whether all of it is here, since the answer
   * can be faster.
   */
  private async asStep<T>(
    title: string,
    work: () => Promise<T>,
    came: (steps: number, done: T) => boolean,
  ): Promise<T> {
    const { doc, history, provider } = this;
    let steps = 0;
    const count = () => {
      steps++;
      // What follows joins it.
      history.captureTimeout = Infinity;
    };
    this.run = undefined;
    history.captureTimeout = 0;
    history.on('stack-item-added', count);
    history.on('stack-item-updated', count);
    history.trackedOrigins.add(provider);
    try {
      const done = await work();
      await new Promise<void>((resolve) => {
        const look = () => {
          if (!came(steps, done)) return;
          doc.off('afterTransactionCleanup', look);
          clearTimeout(late);
          resolve();
        };
        const late = setTimeout(() => {
          doc.off('afterTransactionCleanup', look);
          resolve();
        }, ARRIVES);
        doc.on('afterTransactionCleanup', look);
        look();
      });
      return done;
    } finally {
      history.trackedOrigins.delete(provider);
      history.off('stack-item-added', count);
      history.off('stack-item-updated', count);
      history.captureTimeout = 0;
      if (steps) history.undoStack.at(-1)?.meta.set('title', title);
    }
  }

  /** The widgets of a page, for the board. */
  widgetsOn(page: string | null): PageWidgets {
    const next = (stack: Y.UndoManager['undoStack']): string | undefined => {
      const last = stack.at(-1);
      return last && ((last.meta.get('title') as string | undefined) ?? 'the last change');
    };
    return new PageWidgets(
      {
        doc: () => this.shown,
        version: () => this.version,
        subscribe: this.subscribe,
        step: (title, work, run) => {
          // For a moment after the engine came back, its document is not here yet, and nothing can go into it.
          if (this.shown === this.doc) this.change(work, title, run);
        },
        endRun: () => (this.run = undefined),
        undo: this.undo,
        redo: this.redo,
        undoes: () => next(this.history.undoStack),
        redoes: () => next(this.history.redoStack),
      },
      page,
    );
  }

  /** What every widget says, on all pages, in the order of the pages. */
  sayings(): { id: string; name: string; page: string; sentence: string; words: string }[] {
    const pages = pagesIn(this.shown).map(([id]) => id);
    return mapsIn(this.shown, 'widgets')
      .map(([id, widget]) => ({
        id,
        name: nameOf(id, (field) => widget.get(field)),
        page: text(widget.get('page')),
        sentence: text(widget.get('sentence')),
        words: text(widget.get('words')),
      }))
      .sort((a, b) => pages.indexOf(a.page) - pages.indexOf(b.page));
  }

  find = (place: Place): { name: string; page?: string } | null => {
    const { page, widget, point } = place;
    if (widget !== undefined) {
      const found = this.doc.getMap('widgets').get(widget);
      if (!(found instanceof Y.Map)) return null;
      const name = nameOf(widget, (field) => found.get(field));
      const at = point && Object.values(point).join(', ');
      return {
        name: [name, at].filter(Boolean).join(', '),
        page: text(found.get('page')),
      };
    }
    if (page === undefined) return { name: WHOLE };
    const found = this.doc.getMap('pages').get(page);
    return found instanceof Y.Map ? { name: text(found.get('title')) || page, page } : null;
  };

  rename = (title: string): void =>
    this.change(() => void this.doc.getMap(DASHBOARD).set('title', title));
  undo = (): void => void this.next(() => this.back('undoStack', 'redoStack'));
  redo = (): void => void this.next(() => this.back('redoStack', 'undoStack'));

  private back(from: Stack, to: Stack): Promise<void> | void {
    this.run = undefined;
    const { history } = this;
    const step = history[from].at(-1);
    const title: unknown = step?.meta.get('title');
    if (step?.meta.has(MODEL)) {
      history[from].pop();
      this.steps();
      return this.toModel({ back: step.meta.get(MODEL) }).then(
        ({ back }) => this.push(to, String(title), back, history),
        (failed: Error) => {
          if (failed instanceof Stopped && history === this.history) {
            history[from].push(step);
            this.steps();
          }
          this.set({ notice: null });
          this.set({ notice: failed.message });
        },
      );
    }
    if (from === 'undoStack') history.undo();
    else history.redo();
    if (title) history[to].at(-1)?.meta.set('title', title);
  }

  // The metrics are in a file of their own, which the engine changes. Each change is still one step of the same undo:
  // a step of the document with nothing in it, but for what the engine needs to take the change back.

  private readonly steps = (): void => {
    const { undoStack, redoStack } = this.history;
    this.set({ canUndo: undoStack.length > 0, canRedo: redoStack.length > 0 });
  };

  /** What is asked of the engine is done in turn, so that undo is about the step before it. */
  private turn: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  private next<T>(work: () => Promise<T> | T): Promise<T> {
    // With nothing before it, it is done at once.
    const mine = this.waiting ? this.turn.then(work) : Promise.resolve(work());
    this.waiting++;
    this.turn = mine.then(
      () => void this.waiting--,
      () => void this.waiting--,
    );
    return mine;
  }

  private push(stack: Stack, title: string, back: unknown, history: Y.UndoManager): void {
    // The engine opened the dashboard anew meanwhile, and nothing before that can be undone.
    if (history !== this.history) return;
    const none = Y.createDeleteSet();
    const meta = new Map<unknown, unknown>([
      ['title', title],
      [MODEL, back],
    ]);
    history[stack].push({
      insertions: none,
      deletions: none,
      meta,
    } as (typeof history)[Stack][number]);
    this.steps();
  }

  private async toModel(body: object, what = 'model'): Promise<Record<string, unknown>> {
    const answer = await this.ask(what, body);
    const stamp = typeof answer.data === 'string' ? answer.data : null;
    // The page has no rows yet of a file that is new.
    if (answer.rows) this.onData?.(stamp);
    else this.onModel?.(answer.model as ModelView, stamp);
    const left = answer.leftBehind as string[] | undefined;
    if (left?.length)
      this.set({ notice: `The old name could not be changed in ${left.join(', ')}.` });
    return answer;
  }

  /** Changes the model as one step of undo, or fails with a sentence for the person. */
  private modelStep = (title: string, body: object, what?: string) =>
    this.next(async () => {
      const { history } = this;
      const answer = await this.toModel(body, what);
      this.run = undefined;
      history.clear(false, true);
      this.push('undoStack', title, answer.back, history);
      return answer;
    });

  editModel = async (edits: ModelEdit[]): Promise<void> =>
    void (await this.modelStep('Metric', { edits }));

  /** Marks a metric as verified by the person here, or takes the mark away. */
  verify = async (metric: string, isVerified: boolean): Promise<void> => {
    const now = new Date();
    const day = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
    const on = isVerified && { on: day.toISOString().slice(0, 10) };
    await this.modelStep('Verified', { metric, ...on }, 'model/verify');
  };

  /** The files of the project that the dashboard does not use yet. */
  dataFiles = async (): Promise<DataFile[]> => (await this.ask('data/files')).files as DataFile[];

  /** Takes a file into the data, and says what the person should know of it. */
  addData = async (from: string): Promise<string[]> =>
    (await this.modelStep('Data', { files: [from] }, 'data/add')).notes as string[];

  private pageActions(): PageActions {
    const all = () => this.doc.getMap('pages');
    /** The order that puts a page right after another, or first. The others get new ones only where they must. */
    const orderAfter = (after: string | null, without?: string): number => {
      const others = pagesIn(this.doc).filter(([id]) => id !== without);
      const at = others.findIndex(([id]) => id === after);
      const [low, high] = [at, at + 1].map((i) => others[i] && orderOf(others[i][1]));
      if (low === undefined && high === undefined) return 1;
      if (low === undefined && Number.isFinite(high)) return high! - 1;
      if (high === undefined && Number.isFinite(low)) return low! + 1;
      const between = (low! + high!) / 2;
      if (low! < between && between < high! && Number.isFinite(high)) return between;
      others.forEach(([, page], i) => page.set('order', i <= at ? i + 1 : i + 2));
      return at + 2;
    };
    const fieldsOf = (id: string) => all().get(id) as Fields | undefined;
    const widgetsOn = (page: string) =>
      mapsIn(this.doc, 'widgets').filter(([, widget]) => widget.get('page') === page);
    return {
      add: (after) =>
        this.change(() => {
          const id = newId('page');
          const order = orderAfter(after);
          const title = `Page ${all().size + 1}`;
          all().set(id, new Y.Map<unknown>(Object.entries({ title, order })));
          return id;
        }),
      rename: (id, title) => this.change(() => void fieldsOf(id)?.set('title', title)),
      duplicate: (from) =>
        this.change(() => {
          const id = newId('page');
          const order = orderAfter(from);
          const title = `${text(fieldsOf(from)?.get('title')) || from}, copy`;
          const fields = { ...fieldsOf(from)?.toJSON(), title, order };
          all().set(id, new Y.Map<unknown>(Object.entries(fields)));
          const groups = new Map<unknown, string>();
          for (const [, widget] of widgetsOn(from)) {
            const copy: Record<string, unknown> = { ...widget.toJSON(), page: id };
            // A group is its widgets, so the copies are one of their own.
            if (copy.group !== undefined) {
              if (!groups.has(copy.group)) groups.set(copy.group, newId('group'));
              copy.group = groups.get(copy.group);
            }
            this.doc.getMap('widgets').set(newId('widget'), new Y.Map(Object.entries(copy)));
          }
          return id;
        }),
      setAbout: (id, field) =>
        this.change(() => {
          if (field === null) fieldsOf(id)?.delete('about');
          else fieldsOf(id)?.set('about', field);
        }),
      move: (id, after) =>
        this.change(() => void fieldsOf(id)?.set('order', orderAfter(after, id))),
      remove: (id) =>
        this.change(() => {
          for (const [widget] of widgetsOn(id)) this.doc.getMap('widgets').delete(widget);
          all().delete(id);
        }),
    };
  }

  /** Asks the engine for something about this dashboard, or fails with a sentence for the person. */
  private async ask(
    what: string,
    body?: object,
    about: Record<string, string> = {},
  ): Promise<Record<string, unknown>> {
    const answer = await (
      body
        ? fetch(`/api/dashboard/${what}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: this.path, ...body }),
          })
        : fetch(`/api/dashboard/${what}?${new URLSearchParams({ path: this.path, ...about })}`, {
            cache: 'no-store',
          })
    ).catch(() => {
      throw new Stopped('The canvas has stopped, so this was not done.');
    });
    if (!answer.ok) throw new Error((await answer.text()) || 'This was not done.');
    return (await answer.json().catch(() => ({}))) as Record<string, unknown>;
  }

  private versionActions(): VersionActions {
    return {
      draftOf: this.described.draftOf ?? null,
      used: usedHere.take(this.path),
      list: async () => {
        const [about, all] = await Promise.all([this.ask('describe'), this.ask('versions')]);
        return { drafts: about.drafts as Kept['drafts'], versions: all.versions as Version[] };
      },
      keep: async (name) => void (await this.ask('versions/keep', { name })),
      look: async (id) => lookedAt(await this.ask('version', undefined, { id }), this.doc),
      restore: async (id) =>
        void (await this.asStep(
          'Restore',
          () => this.ask('versions/restore', { id }),
          (steps) => steps > 0,
        )),
      begin: async (name) => (await this.ask('drafts/begin', { name })).path as string,
      use: async () => {
        const { path, before, both } = await this.ask('drafts/use', {});
        usedHere.keep(path as string, { before: before as string, both: both as string[] });
        return path as string;
      },
      drop: async (path) => void (await this.ask('home/delete', { path })),
      open: (path) => location.assign(`/?dashboard=${encodeURIComponent(path)}`),
    };
  }

  private reviewActions(): ReviewActions {
    const say = (body: string, toClaude: boolean): [string, unknown] => {
      const id = newId('c');
      keptHere.add('mine', this.path, id);
      const comment = {
        author: { kind: 'person', name: this.described.person ?? 'Someone' },
        body,
        createdAt: new Date().toISOString(),
        ...((toClaude || asksAi(body)) && { toClaude: true }),
      };
      return [`comments.${id}`, comment];
    };
    const thread = (id: string) => this.doc.getMap('comments').get(id) as Fields | undefined;
    // Not steps of undo, which is for what is on the dashboard.
    const set = (field: string, value: string) => this.doc.getMap(DASHBOARD).set(field, value);
    return {
      start: (place, body, toClaude) => {
        const id = newId('t');
        const fields = { version: 1, anchor: place, status: 'open' };
        const entries = [...Object.entries(fields), say(body, toClaude)] as [string, unknown][];
        this.doc.getMap('comments').set(id, new Y.Map(entries));
        return id;
      },
      reply: (id, body) => void thread(id)?.set(...say(body, false)),
      resolve: (id, resolved) => void thread(id)?.set('status', resolved ? 'resolved' : 'open'),
      settle: async (ids, accept) => {
        let refused = 0;
        const open = this.doc.getMap('suggestions');
        const gone: string[] = [];
        await this.asStep(
          accept ? 'Accept' : 'Reject',
          async () => {
            for (const id of ids) {
              const said = await this.ask('suggestions/settle', { id, accept });
              if (Array.isArray(said.refused) ? said.refused.length : said.refused) refused++;
              else gone.push(id);
            }
          },
          () => gone.every((id) => !open.has(id)),
        );
        if (refused)
          throw new Error(
            'Something there was changed since, so part of this was not accepted. You can reject it.',
          );
      },
      undoClaude: async () => void (await this.ask('claude/undo', {})),
      setMode: (mode: ClaudeMode) => void set('mode', mode),
      setStanding: (standing: ReviewState) =>
        void set('state', standing === 'in-review' ? 'review' : standing),
    };
  }

  /** Told what the engine says of the data: another text once the model or one of its files changed, null without one. */
  onData: ((stamp: string | null) => void) | undefined;

  /** Told of the metrics as they are after a change that was made here. */
  onModel: ((view: ModelView, stamp: string | null) => void) | undefined;

  getState = (): State => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private set(patch: Partial<State>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}
