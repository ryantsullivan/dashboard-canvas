// What the frame knows of an open dashboard, and what it can ask of it. `live.ts` has the one that the engine
// saves, and `demo/` a made-up one with everything in it, for the tests.
//
// What a dashboard cannot do yet is left out, and the frame then dims it or does not show it.
import type { ClaudeMode, ConnectionState, ReviewState } from '@canvas/design';
import type { Shown } from './widgets';

/** What something is about: a page, a widget, or a point of one. With none of them it is the whole dashboard. */
export interface Place {
  page?: string;
  widget?: string;
  /** A point by its values, such as its month. */
  point?: Record<string, string>;
}

export interface Page {
  id: string;
  title: string;
  /** The field that it is about, such as `Shops[Shop]`. It then shows one shop at a time. */
  about?: string;
}

/** A comment thread, as `Thread` in canvas-talk writes it. */
export interface Thread {
  id: string;
  anchor: Place;
  status: 'open' | 'resolved';
  /** Oldest first. */
  comments: Comment[];
}

export interface Comment {
  id: string;
  author: { kind: 'person' | 'claude'; name: string };
  body: string;
  /** RFC 3339, in UTC. */
  createdAt: string;
  toClaude?: boolean;
}

/** One thing that a suggestion changes. `docs/FORMAT.md` has the names. */
export interface Change {
  /** `dashboard`, `pages/<id>` or `widgets/<id>`. */
  part: string;
  /** Left out where the change is about the whole part, which is then new or goes. */
  field?: string;
  before?: unknown;
  after?: unknown;
}

export interface Suggestion {
  id: string;
  author: { kind: 'person' | 'claude'; name: string };
  createdAt?: string;
  /** Why, in one sentence. */
  reason?: string;
  changes: Change[];
  /** The changes, by their numbers from 0, whose place somebody changed since. They can only be rejected. */
  stale?: number[];
}

export interface State {
  connection: Exclude<ConnectionState, 'saving'>;
  /** Whether everything is in the files. Only the engine can say so. */
  saved: boolean;
  title: string;
  /** Whether nothing is on it yet. */
  empty: boolean;
  /** Null where the dashboard has no pages. */
  pages: Page[] | null;
  threads: Thread[];
  suggestions: Suggestion[];
  mode: ClaudeMode;
  standing: ReviewState;
  /** Claude at work, and where. */
  claude: { status: string; place?: Place } | null;
  /** Whether Claude hears at once what is asked here. Left out while that is not known. */
  hears?: boolean;
  /** The threads whose last question Claude has read. */
  seen: string[];
  canUndo: boolean;
  canRedo: boolean;
  /** Whether there is a change of Claude's to take back. */
  canUndoClaude: boolean;
  /** Something that the person should know, such as what was not kept. */
  notice: string | null;
}

/** Changes to the pages. Each is one step of undo. */
export interface PageActions {
  /** Makes a page after another one, and answers with its id. */
  add: (after: string | null) => string;
  rename: (id: string, title: string) => void;
  duplicate: (id: string) => string;
  /** What it is about from now on, or null for everything. */
  setAbout: (id: string, field: string | null) => void;
  /** Puts it right after another, or first. */
  move: (id: string, after: string | null) => void;
  remove: (id: string) => void;
}

export interface ReviewActions {
  /** Starts a thread, and answers with its id. */
  start: (place: Place, body: string, toClaude: boolean) => string;
  reply: (thread: string, body: string) => void;
  resolve: (thread: string, resolved: boolean) => void;
  /** Fails with a sentence for the person, for one when something there was changed since. */
  settle: (suggestions: string[], accept: boolean) => Promise<void>;
  undoClaude: () => Promise<void>;
  setMode: (mode: ClaudeMode) => void;
  setStanding: (standing: ReviewState) => void;
}

/** An earlier version. */
export interface Version {
  id: string;
  /** Empty where the engine kept it by itself. */
  name: string;
  createdAt: string;
  /** Somebody kept it by name. */
  kept: boolean;
}

export interface Kept {
  /** The newest first. */
  versions: Version[];
  drafts: { path: string; title: string }[];
}

/** An earlier version as the page shows it. */
export interface Looked {
  pages: Page[];
  /** `since` is what became of a widget after that version. */
  widgets: (Shown & { page: string; since: 'changed' | 'deleted' | null })[];
  /** How many widgets came after it. */
  added: number;
}

/** What a draft brought into the dashboard. */
export interface Used {
  /** The version that takes it back. */
  before: string;
  /** What had been changed in both, such as `widgets/revenue title`. The draft's stands. */
  both: string[];
}

/**
 * Earlier versions, and drafts, which the page calls explorations since Draft is where a dashboard stands. Each fails with a sentence for the person. `Versions.tsx`
 * is all that uses it.
 */
export interface VersionActions {
  /** The dashboard that this one is a draft of. */
  draftOf: string | null;
  /** The draft that was put into this dashboard right before its page opened. */
  used: Used | null;
  list: () => Promise<Kept>;
  keep: (name: string) => Promise<void>;
  /** An earlier version, to look at. */
  look: (id: string) => Promise<Looked>;
  /** Puts a version in the place of what is there. It is one step of undo. */
  restore: (id: string) => Promise<void>;
  /** Makes a draft, and answers with its path. */
  begin: (name: string) => Promise<string>;
  /** Puts this draft into its dashboard, and answers with the path of that. */
  use: () => Promise<string>;
  /** Deletes a draft. The page of all files can bring it back. */
  drop: (path: string) => Promise<void>;
  /** Goes to a draft or a dashboard. */
  open: (path: string) => void;
}

export interface Dashboard {
  /** Its folder in the project. */
  readonly path: string;
  getState: () => State;
  subscribe: (listener: () => void) => () => void;
  /** What a place is called and which page it is on, or null when it is gone. */
  find: (place: Place) => { name: string; page?: string } | null;
  rename: (title: string) => void;
  undo: () => void;
  redo: () => void;
  pages?: PageActions;
  review?: ReviewActions;
  versions?: VersionActions;
}

export const NOTHING_YET: State = {
  connection: 'connecting',
  saved: false,
  title: '',
  empty: true,
  pages: null,
  threads: [],
  suggestions: [],
  mode: 'auto',
  standing: 'draft',
  claude: null,
  seen: [],
  canUndo: false,
  canRedo: false,
  canUndoClaude: false,
  notice: null,
};

export const WHOLE = 'The whole dashboard';
