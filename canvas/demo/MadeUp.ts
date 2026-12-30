// A dashboard that no engine keeps, with everything that the frame can show. It is for the tests and for trying
// the frame, and never ships.
import {
  NOTHING_YET,
  WHOLE,
  type Dashboard,
  type PageActions,
  type Place,
  type ReviewActions,
  type State,
  type VersionActions,
} from '../src/dashboard';

export interface Widget {
  id: string;
  page: string;
  title: string;
}

const START: State = {
  ...NOTHING_YET,
  connection: 'connected',
  saved: true,
  title: 'Harbour shops',
  empty: false,
  pages: [
    { id: 'overview', title: 'Overview' },
    { id: 'shops', title: 'Shops' },
    { id: 'costs', title: 'Costs' },
  ],
  hears: true,
  threads: [
    {
      id: 't-1',
      anchor: { widget: 'revenue' },
      status: 'open',
      comments: [
        {
          id: 'c-1',
          author: { kind: 'person', name: 'You' },
          body: 'Why did June jump?',
          createdAt: '2026-07-02T09:00:00Z',
          toClaude: true,
        },
        {
          id: 'c-2',
          author: { kind: 'claude', name: 'AI' },
          body: 'The Quay shop opened on June 3.',
          createdAt: '2026-07-02T09:02:00Z',
        },
      ],
    },
  ],
  suggestions: [
    {
      id: 's-1',
      author: { kind: 'claude', name: 'AI' },
      reason: 'The title says what happened',
      changes: [
        {
          part: 'widgets/revenue',
          field: 'title',
          before: 'Against target',
          after: 'The gap closed in June',
        },
      ],
    },
    {
      id: 's-2',
      author: { kind: 'claude', name: 'AI' },
      reason: 'Costs read better from the largest down',
      changes: [
        { part: 'widgets/costs-by-kind', field: 'options.sort', before: 'name', after: 'largest' },
        { part: 'widgets/costs-by-kind', field: 'place', before: { w: 12 }, after: { w: 24 } },
      ],
    },
  ],
  canUndoClaude: true,
};

export class MadeUp implements Dashboard {
  readonly path = 'reports/harbour-shops.dash';
  widgets: Widget[] = [
    { id: 'revenue', page: 'overview', title: 'Against target' },
    { id: 'profit', page: 'overview', title: 'Profit' },
    { id: 'by-shop', page: 'shops', title: 'Sales by shop' },
    { id: 'costs-by-kind', page: 'costs', title: 'Costs by kind' },
  ];
  private state: State;
  private readonly listeners = new Set<() => void>();
  private before: State[] = [];
  private after: State[] = [];
  private made = 0;

  constructor(patch: Partial<State> = {}) {
    this.state = { ...START, ...patch };
    if (this.state.empty) this.widgets = [];
  }

  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  set = (patch: Partial<State>) => {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  };
  find = ({ page, widget }: Place) => {
    if (widget) {
      const found = this.widgets.find((one) => one.id === widget);
      return found ? { name: found.title, page: found.page } : null;
    }
    if (!page) return { name: WHOLE };
    const found = this.state.pages?.find((one) => one.id === page);
    return found ? { name: found.title, page } : null;
  };

  private step(patch: Partial<State>) {
    this.before.push(this.state);
    this.after = [];
    this.set({ ...patch, canUndo: true, canRedo: false });
  }
  private go(from: State[], to: State[]) {
    const there = from.pop();
    if (!there) return;
    to.push(this.state);
    const { title, pages } = there;
    this.set({ title, pages, canUndo: this.before.length > 0, canRedo: this.after.length > 0 });
  }
  rename = (title: string) => this.step({ title });
  undo = () => this.go(this.before, this.after);
  redo = () => this.go(this.after, this.before);

  private put(page: { id: string; title: string }, after: string | null) {
    const pages = this.state.pages!.filter((one) => one.id !== page.id);
    pages.splice(pages.findIndex((one) => one.id === after) + 1, 0, page);
    this.step({ pages });
    return page.id;
  }
  pages: PageActions = {
    add: (after) =>
      this.put({ id: `new-${++this.made}`, title: `Page ${this.state.pages!.length + 1}` }, after),
    rename: (id, title) =>
      this.step({
        pages: this.state.pages!.map((one) => (one.id === id ? { ...one, title } : one)),
      }),
    duplicate: (id) =>
      this.put({ id: `new-${++this.made}`, title: `${this.find({ page: id })!.name}, copy` }, id),
    setAbout: (id, field) =>
      this.step({
        pages: this.state.pages!.map(({ about: _, ...one }) =>
          one.id === id && field !== null ? { ...one, about: field } : one,
        ),
      }),
    move: (id, after) =>
      void this.put(
        this.state.pages!.find((one) => one.id === id)!,
        after,
      ),
    remove: (id) => this.step({ pages: this.state.pages!.filter((one) => one.id !== id) }),
  };

  private say = (body: string, toClaude: boolean) => ({
    id: `c-new-${++this.made}`,
    author: { kind: 'person' as const, name: 'You' },
    body,
    createdAt: new Date().toISOString(),
    toClaude,
  });
  versions: VersionActions = {
    draftOf: new URLSearchParams(location.search).has('draft') ? this.path : null,
    used: null,
    list: async () => ({
      drafts: [{ path: `${this.path}/drafts/bolder.dash`, title: 'Bolder' }],
      versions: [
        { id: 'v-2', name: '', createdAt: '2026-07-02T09:00:00Z', kept: false },
        { id: 'v-1', name: 'Before the meeting', createdAt: '2026-07-01T09:00:00Z', kept: true },
      ],
    }),
    keep: async () => {},
    look: async () => ({
      added: 0,
      pages: [{ id: 'overview', title: 'Overview' }],
      widgets: [
        {
          ...{ id: 'revenue', name: 'Revenue', page: 'overview', since: 'changed' },
          place: { x: 0, y: 0, w: 24, h: 12 },
          fields: { type: 'data', title: 'Revenue', sentence: 'Show Revenue by Month as a line' },
        },
        {
          ...{ id: 'note', name: 'Good year.', page: 'overview', since: 'deleted' },
          place: { x: 24, y: 0, w: 24, h: 12 },
          fields: { type: 'words', words: 'Good year.' },
        },
      ],
    }),
    restore: async () => {},
    begin: async () => `${this.path}/drafts/new.dash`,
    use: async () => this.path,
    drop: async () => {},
    open: () => {},
  };

  review: ReviewActions = {
    start: (anchor, body, toClaude) => {
      const id = `t-new-${++this.made}`;
      const thread = { id, anchor, status: 'open' as const, comments: [this.say(body, toClaude)] };
      this.set({ threads: [...this.state.threads, thread] });
      return id;
    },
    reply: (id, body) =>
      this.set({
        threads: this.state.threads.map((one) =>
          one.id === id ? { ...one, comments: [...one.comments, this.say(body, false)] } : one,
        ),
      }),
    resolve: (id, resolved) =>
      this.set({
        threads: this.state.threads.map((one) =>
          one.id === id ? { ...one, status: resolved ? 'resolved' : 'open' } : one,
        ),
      }),
    settle: async (ids) =>
      this.set({ suggestions: this.state.suggestions.filter((one) => !ids.includes(one.id)) }),
    undoClaude: async () => this.set({ canUndoClaude: false }),
    setMode: (mode) => this.set({ mode }),
    setStanding: (standing) => this.set({ standing }),
  };
}
