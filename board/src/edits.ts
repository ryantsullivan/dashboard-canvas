// The widgets of a page, and what the person did to them, so that it can be undone.
import { samePlace, type Widget } from './place.ts';

/** One widget before and after. Nothing before: it was added. Nothing after: it was removed. */
interface Change<W> {
  before?: W;
  after?: W;
}

export interface Edit<W> {
  /** In a few words, such as "Move". */
  title: string;
  changes: Map<string, Change<W>>;
  /** Steps in a row with the same one are one step to undo, as when an arrow key is pressed again and again. */
  run?: string;
}

const FIELDS = ['name', 'group', 'locked'] as const;

const same = <W extends Widget>(a: W, b: W) =>
  a === b || (samePlace(a.place, b.place) && FIELDS.every((f) => (a[f] || '') === (b[f] || '')));

/**
 * The page as the person sees it. The live document gives what others changed to `receive`, and hears of the
 * person's own changes from `saves`. Undo takes back only what the person did: a widget that Claude moved since
 * keeps the place that Claude gave it.
 */
export class Edits<W extends Widget = Widget> {
  private all: W[];
  private done: Edit<W>[] = [];
  private undone: Edit<W>[] = [];
  private listeners = new Set<() => void>();

  /** Is told of every change that the person makes, undoing included, as one step each. */
  private saves: (changes: Map<string, W | undefined>, title: string) => void;

  constructor(widgets: W[], saves: Edits<W>['saves'] = () => {}) {
    this.all = widgets;
    this.saves = saves;
  }

  /** The same array until something changes. */
  readonly widgets = () => this.all;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  get undoes(): string | undefined {
    return this.done.at(-1)?.title;
  }

  get redoes(): string | undefined {
    return this.undone.at(-1)?.title;
  }

  /** Changes some widgets. Without `run`, each call is a step of its own. */
  change(title: string, next: Map<string, W | undefined>, run?: string) {
    const changes = new Map<string, Change<W>>();
    for (const [id, to] of next) {
      const after = to && plain(to);
      const before = this.all.find((w) => w.id === id);
      if (before && after ? !same(before, after) : before !== after)
        changes.set(id, { before, after });
    }
    const last = this.done.at(-1);
    if (run && last?.run === run) {
      for (const [id, { before, after }] of changes) {
        const first = last.changes.get(id);
        const from = first ? first.before : before;
        // Back where the run began, so there is nothing to undo for it.
        if (from && after && same(from, after)) last.changes.delete(id);
        else last.changes.set(id, { before: from, after });
      }
      if (!last.changes.size) this.done.pop();
    } else if (changes.size) this.done.push({ title, changes, run });
    if (!changes.size) return;
    this.undone = [];
    this.put(new Map([...changes].map(([id, c]) => [id, c.after])), title);
  }

  /** What comes next is a step of its own. */
  endRun() {
    const last = this.done.at(-1);
    if (last) last.run = undefined;
  }

  undo() {
    this.step(this.done, this.undone, 'before', 'after', 'Undo');
  }

  redo() {
    this.step(this.undone, this.done, 'after', 'before', 'Redo');
  }

  private step(
    from: Edit<W>[],
    to: Edit<W>[],
    side: 'before' | 'after',
    other: 'before' | 'after',
    word: string,
  ) {
    const edit = from.pop();
    if (!edit) return;
    edit.run = undefined;
    const next = new Map<string, W | undefined>();
    for (const [id, change] of edit.changes) {
      const now = this.all.find((w) => w.id === id);
      const [was, will] = [change[other], change[side]];
      // Someone else changed it, removed it or put it back since: theirs stays.
      if (now && was ? !same(now, was) : now !== was) continue;
      // What else it holds, such as its sentence, stays as it is now.
      next.set(id, now && will ? plain({ ...now, ...own(will) }) : will);
    }
    to.push(edit);
    this.put(next, `${word}: ${edit.title}`);
  }

  private put(next: Map<string, W | undefined>, title: string) {
    if (!next.size) return this.tell();
    const kept = this.all.flatMap((w) => {
      if (!next.has(w.id)) return [w];
      const now = next.get(w.id);
      return now ? [now] : [];
    });
    const had = new Set(this.all.map((w) => w.id));
    this.all = [...kept, ...[...next].flatMap(([id, w]) => (w && !had.has(id) ? [w] : []))];
    this.saves(next, title);
    this.tell();
  }

  /** The page as others left it. */
  receive(widgets: W[]) {
    this.all = widgets;
    this.tell();
  }

  private tell() {
    for (const listener of this.listeners) listener();
  }
}

/** The part of a widget that the board changes. */
const own = ({ place, group, locked }: Widget) => ({ place, group, locked });

/** Without the fields that say nothing, as they are in the files. */
function plain<W extends Widget>(widget: W): W {
  const it = { ...widget };
  if (!it.group) delete it.group;
  if (!it.locked) delete it.locked;
  return it;
}
