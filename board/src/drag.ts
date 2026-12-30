// A drag on the board, from the press to the drop. While it goes on, nothing is drawn by React: each frame sets
// the places of the elements themselves, and the page changes once, at the end.
import { LONG_PRESS_ROOM } from '@canvas/design';
import {
  alike,
  changed,
  makeRoom,
  onPage,
  resized,
  snapped,
  snappedSides,
  swap,
  type Places,
} from './layout';
import {
  COLUMNS,
  ROW,
  around,
  bottom,
  fine,
  overlap,
  right,
  toPixels,
  type Place,
  type Rect,
  type Widget,
} from './place';

/** How far the pointer goes before a press is a drag, in pixels. */
const FAR = 4;
/** How near the edge of the view a drag scrolls it, and how fast at most, in pixels a frame. */
const EDGE = 48;
const FASTEST = 18;

export interface Surface {
  view: HTMLElement;
  board: HTMLElement;
  /** Where the outline of the landing place, the guides and the box that selects are drawn. */
  marks: HTMLElement;
  /** Around what is selected, with its handles. */
  frame: HTMLElement;
  element: (id: string) => HTMLElement | undefined;
}

export interface Page {
  widgets: Widget[];
  /** Where they show, which in a narrow window is not where they are. */
  shown: Places;
  narrow: boolean;
  width: number;
}

export type Grip =
  | { kind: 'move'; ids: string[] }
  | { kind: 'size'; ids: string[]; sides: string }
  | { kind: 'pick'; before: string[] };

export interface Dropped {
  title: 'Move' | 'Resize' | 'Swap';
  places: Places;
}

interface Hands {
  surface: () => Surface | null;
  page: () => Page;
  /** Selected by the box that is drawn. */
  onPick: (ids: string[]) => void;
  /** It ended, with what changed, or was given up. */
  onEnd: (dropped?: Dropped) => void;
}

export function put(el: HTMLElement, { left, top, width, height }: Rect) {
  el.style.transform = `translate(${left}px, ${top}px)`;
  const [w, h] = [`${width}px`, `${height}px`];
  // Setting a size that it has already would still cost the browser a look.
  if (el.style.width !== w) el.style.width = w;
  if (el.style.height !== h) el.style.height = h;
}

/** How high the board is with these on it. */
export const heightOf = (places: Iterable<Place>) =>
  Math.ceil(Math.max(0, ...[...places].map(bottom)) * ROW);

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
/** The key that turns snapping off. */
export const loosens = (e: { ctrlKey: boolean; metaKey: boolean }) =>
  isMac ? e.metaKey : e.ctrlKey;

/** One press on the board. It says that it is `live` once it is a drag. */
export class Drag {
  live = false;
  private grip: Grip;
  private hands: Hands;
  private pointer: number;
  private touch: boolean;
  /** Where the press was: on the screen, and on the board. */
  private pressed: { x: number; y: number };
  private from = { x: 0, y: 0 };
  private at: { x: number; y: number };
  private loose: boolean;
  private frame = 0;
  private landing: { key: string; page: Page; places: Places; swapped?: string } | undefined;
  private stop = new AbortController();

  constructor(e: PointerEvent, grip: Grip, hands: Hands) {
    this.grip = grip;
    this.hands = hands;
    this.pointer = e.pointerId;
    this.touch = e.pointerType !== 'mouse';
    this.pressed = this.at = { x: e.clientX, y: e.clientY };
    this.loose = loosens(e);
    const box = hands.surface()!.board.getBoundingClientRect();
    this.from = { x: e.clientX - box.left, y: e.clientY - box.top };
    const { signal } = this.stop;
    addEventListener('pointermove', this.move, { signal });
    addEventListener('pointerup', this.up, { signal });
    addEventListener('pointercancel', this.gone, { signal });
    addEventListener('blur', this.cancel, { signal });
    addEventListener('keydown', this.key, { signal, capture: true });
    addEventListener('keyup', this.key, { signal, capture: true });
  }

  private move = (e: PointerEvent) => {
    if (e.pointerId !== this.pointer) return;
    this.at = { x: e.clientX, y: e.clientY };
    this.loose = loosens(e);
    if (!this.live) {
      const far = Math.hypot(this.at.x - this.pressed.x, this.at.y - this.pressed.y);
      if (far <= (this.touch ? LONG_PRESS_ROOM : FAR)) return;
      this.begin();
    }
    this.ask();
  };

  private begin() {
    const surface = this.hands.surface();
    if (!surface) return this.cancel();
    this.live = true;
    try {
      surface.board.setPointerCapture(this.pointer);
    } catch {
      // The pointer went as the drag began.
    }
    surface.board.dataset.dragging = this.grip.kind;
    if (this.grip.kind !== 'pick')
      for (const id of this.grip.ids) surface.element(id)?.setAttribute('data-held', '');
  }

  private key = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && e.type === 'keydown') {
      if (!this.live) return;
      e.preventDefault();
      e.stopPropagation();
      return this.cancel();
    }
    if (loosens(e) === this.loose) return;
    this.loose = loosens(e);
    if (this.live) this.ask();
  };

  /** Once a frame, however often the pointer says something. */
  private ask() {
    if (!this.frame) this.frame = requestAnimationFrame(this.draw);
  }

  /** What the page holds was changed by someone else, or it has another width. */
  again() {
    if (this.live) this.ask();
  }

  private up = (e: PointerEvent) => {
    if (e.pointerId !== this.pointer) return;
    if (!this.live) return this.over();
    this.at = { x: e.clientX, y: e.clientY };
    this.loose = loosens(e);
    cancelAnimationFrame(this.frame);
    this.draw();
    const { landing, grip } = this;
    if (!this.stop.signal.aborted)
      this.over(landing && grip.kind !== 'pick' ? this.drop() : undefined);
  };

  private drop(): Dropped | undefined {
    const { page, places, swapped } = this.landing!;
    const next = changed(page.widgets, places);
    if (!next.size) return undefined;
    const title = swapped ? 'Swap' : this.grip.kind === 'size' ? 'Resize' : 'Move';
    return { title, places: next };
  }

  private gone = (e: PointerEvent) => {
    if (e.pointerId === this.pointer) this.cancel();
  };

  cancel = () => {
    if (this.grip.kind === 'pick' && this.live) this.hands.onPick(this.grip.before);
    this.over();
  };

  private over(dropped?: Dropped) {
    if (this.stop.signal.aborted) return;
    this.stop.abort();
    cancelAnimationFrame(this.frame);
    const surface = this.hands.surface();
    if (surface) {
      delete surface.board.dataset.dragging;
      surface.marks.replaceChildren();
      for (const el of surface.board.querySelectorAll('[data-held]'))
        el.removeAttribute('data-held');
    }
    this.hands.onEnd(dropped);
  }

  /** Near an edge the view goes along. Says whether it did. */
  private scroll(view: HTMLElement): boolean {
    const box = view.getBoundingClientRect();
    const speed = (at: number, low: number, high: number) => {
      const near = at < low + EDGE ? at - low - EDGE : at > high - EDGE ? at - high + EDGE : 0;
      return Math.max(-1, Math.min(near / EDGE, 1)) * FASTEST;
    };
    const before = view.scrollTop;
    view.scrollTop += Math.round(speed(this.at.y, box.top, box.bottom));
    return view.scrollTop !== before;
  }

  private draw = () => {
    this.frame = 0;
    const surface = this.hands.surface();
    if (!surface) return this.cancel();
    // Everything is read before anything is set, so that the browser works out the page once a frame.
    const scrolled = this.scroll(surface.view);
    const box = surface.board.getBoundingClientRect();
    const now = { x: this.at.x - box.left, y: this.at.y - box.top };
    const page = this.hands.page();
    if (this.grip.kind === 'pick') this.pick(surface, page, now);
    else {
      this.grip.ids = this.grip.ids.filter((id) => page.shown.has(id));
      if (!this.grip.ids.length) return this.cancel();
      this.carry(surface, page, now, this.grip);
    }
    if (scrolled) this.ask();
  };

  private pick(surface: Surface, page: Page, now: { x: number; y: number }) {
    if (this.grip.kind !== 'pick') return;
    const left = Math.min(now.x, this.from.x);
    const top = Math.min(now.y, this.from.y);
    const box = {
      left,
      top,
      width: Math.abs(now.x - this.from.x),
      height: Math.abs(now.y - this.from.y),
    };
    const [mark] = marksIn(surface.marks, ['db-pick']);
    put(mark!, box);
    const column = page.width / COLUMNS;
    const over = { x: left / column, y: top / ROW, w: box.width / column, h: box.height / ROW };
    const inside = [...page.shown].filter(([, p]) => overlap(p, over)).map(([id]) => id);
    this.hands.onPick([...new Set([...this.grip.before, ...inside])]);
  }

  private carry(
    surface: Surface,
    page: Page,
    now: { x: number; y: number },
    grip: Extract<Grip, { ids: string[] }>,
  ) {
    const { ids } = grip;
    const column = page.width / COLUMNS;
    const [dx, dy] = [(now.x - this.from.x) / column, (now.y - this.from.y) / ROW];
    const held: Places = new Map(ids.map((id) => [id, page.shown.get(id)!]));
    const places = [...held.values()];
    const sizes = grip.kind === 'size' ? grip.sides : undefined;
    const free = !page.narrow && ((!sizes && this.loose) || places.every((p) => p.free));
    const pointed = sizes || free ? undefined : this.under(page, ids, now);
    const others = page.widgets
      .filter((w) => !ids.includes(w.id) && !w.place.free)
      .map((w) => w.place);
    const block = around(places);
    const [gx, gy] = free
      ? [fine(dx), fine(dy)]
      : sizes
        ? snappedSides(block, others, sizes, dx, dy)
        : snapped(block, others, dx, dy);

    const key = `${gx} ${gy} ${free ? 'free' : (pointed ?? '')}`;
    const last = this.landing;
    if (last?.key !== key || last.page !== page) {
      let next: Places;
      if (pointed) next = this.swapped(page, ids[0]!, pointed);
      else if (page.narrow) next = new Map();
      else if (sizes)
        next = makeRoom(page.widgets, tidied(resized(held, sizes, gx, gy)), { gives: sizes });
      else {
        const [mx, my] = onPage(places, gx, gy);
        const layer = Math.max(0, ...page.widgets.map((w) => w.place.layer ?? 0));
        const landing: Places = new Map();
        for (const [id, p] of held) {
          const there = { ...p, x: p.x + mx, y: p.y + my };
          if (free && !p.free) Object.assign(there, { free: true, layer: layer + 1 });
          landing.set(id, there);
        }
        next = makeRoom(page.widgets, tidied(landing));
      }
      this.landing = { key, page, places: next, swapped: pointed };
      this.others(surface, page, next, ids);
      this.outline(surface, page, next, ids, free, pointed);
    }

    // What is held follows the hand and not the grid.
    const drawn = sizes
      ? resized(new Map([...held].map(([id, p]) => [id, { ...p, free: true }])), sizes, dx, dy)
      : new Map([...held].map(([id, p]) => [id, { ...p, x: p.x + dx, y: p.y + dy }]));
    for (const [id, p] of drawn) {
      const el = surface.element(id);
      if (el) put(el, toPixels(p, page.width));
    }
    put(surface.frame, toPixels(around([...drawn.values()]), page.width));
  }

  /** The widget that changes places with the one that is held: the pointer is over the middle of it. */
  private under(page: Page, ids: string[], now: { x: number; y: number }): string | undefined {
    const [id, more] = ids;
    if (!id || more) return undefined;
    const it = page.widgets.find((w) => w.id === id)!;
    if (it.place.free || it.group) return undefined;
    const x = (now.x / page.width) * COLUMNS;
    const y = now.y / ROW;
    const part = page.narrow ? 0 : 0.25;
    return page.widgets.find((w) => {
      if (w.id === id || w.locked || w.group || w.place.free) return false;
      const p = page.shown.get(w.id)!;
      const inside =
        x > p.x + p.w * part &&
        x < right(p) - p.w * part &&
        y > p.y + p.h * part &&
        y < bottom(p) - p.h * part;
      return inside && (page.narrow || alike(it.place, p));
    })?.id;
  }

  private swapped(page: Page, id: string, other: string): Places {
    const find = (which: string) => page.widgets.find((w) => w.id === which)!;
    return swap(find(id), find(other));
  }

  /** The rest of the page makes room, in its own time. */
  private others(surface: Surface, page: Page, next: Places, ids: string[]) {
    if (page.narrow) return;
    for (const w of page.widgets) {
      if (ids.includes(w.id)) continue;
      const el = surface.element(w.id);
      if (el) put(el, toPixels(next.get(w.id) ?? w.place, page.width));
    }
    const high = heightOf([...page.widgets.map((w) => next.get(w.id) ?? w.place)]);
    // Never lower while something is held, or the page would scroll under the hand.
    const had = parseFloat(surface.board.style.height) || 0;
    if (high + ROW * 8 > had) surface.board.style.height = `${high + ROW * 8}px`;
  }

  private outline(
    surface: Surface,
    page: Page,
    next: Places,
    ids: string[],
    free: boolean,
    pointed?: string,
  ) {
    if (page.narrow) {
      const p = pointed && page.shown.get(pointed);
      const marks = marksIn(surface.marks, p ? ['db-landing'] : []);
      if (p) put(marks[0]!, toPixels(p, page.width));
      return;
    }
    const landing = ids.map((id) => next.get(id)!);
    const lines = free ? [] : guides(page, next, ids);
    const marks = marksIn(surface.marks, [
      ...landing.map(() => 'db-landing'),
      ...lines.map(() => 'db-guide'),
    ]);
    if (free) return void marksIn(surface.marks, []);
    landing.forEach((p, i) => put(marks[i]!, toPixels(p, page.width)));
    lines.forEach((line, i) => put(marks[landing.length + i]!, line));
  }
}

/** Two decimals at most for a free one, and none of what floating point leaves on the others. */
function tidied(places: Places): Places {
  return new Map(
    [...places].map(([id, p]) => [
      id,
      p.free ? { ...p, x: fine(p.x), y: fine(p.y), w: fine(p.w), h: fine(p.h) } : p,
    ]),
  );
}

/** Lines where an edge of what is held is level with that of another. At most one for each side. */
function guides(page: Page, next: Places, ids: string[]): Rect[] {
  const it = around(ids.map((id) => next.get(id)!));
  const others = page.widgets
    .filter((w) => !ids.includes(w.id))
    .map((w) => next.get(w.id) ?? w.place)
    .filter((p) => !p.free);
  const lines: Rect[] = [];
  const box = toPixels(it, page.width);
  const boxes = (level: Place[]) => level.map((p) => toPixels(p, page.width));
  for (const [edge, at] of [
    [(p: Place) => p.x, box.left],
    [right, box.left + box.width],
  ] as const) {
    const level = boxes(others.filter((p) => edge(p) === edge(it)));
    if (!level.length) continue;
    const top = Math.min(box.top, ...level.map((b) => b.top));
    const low = Math.max(box.top + box.height, ...level.map((b) => b.top + b.height));
    lines.push({ left: at, top, width: 1, height: low - top });
  }
  for (const [edge, at] of [
    [(p: Place) => p.y, box.top],
    [bottom, box.top + box.height],
  ] as const) {
    const level = boxes(others.filter((p) => edge(p) === edge(it)));
    if (!level.length) continue;
    const left = Math.min(box.left, ...level.map((b) => b.left));
    const end = Math.max(box.left + box.width, ...level.map((b) => b.left + b.width));
    lines.push({ left, top: at, width: end - left, height: 1 });
  }
  return lines;
}

/** Elements with these classes, the ones from the frame before where there are any. */
function marksIn(parent: HTMLElement, classes: string[]): HTMLElement[] {
  while (parent.children.length > classes.length) parent.lastElementChild!.remove();
  return classes.map((name, i) => {
    const had = parent.children[i] as HTMLElement | undefined;
    if (had?.className === name) return had;
    const el = document.createElement('div');
    el.className = name;
    if (had) had.replaceWith(el);
    else parent.append(el);
    return el;
  });
}
