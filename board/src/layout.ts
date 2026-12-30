// How widgets make room for each other. Everything here works out places from places, so that a drag, a key and
// a change by Claude all come to the same page.
import {
  COLUMNS,
  LEAST,
  around,
  bottom,
  clamp,
  overlap,
  readingOrder,
  right,
  samePlace,
  type Place,
  type Widget,
} from './place.ts';

export type Places = Map<string, Place>;

/** What moves as one: a widget, or a group. */
interface Unit {
  members: { id: string; place: Place }[];
  fixed: boolean;
}

const shifted = (p: Place, dx: number, dy: number): Place => ({ ...p, x: p.x + dx, y: p.y + dy });

const hits = (places: Place[], others: Place[]) =>
  places.some((p) => others.some((o) => overlap(p, o)));

function unitsOf(widgets: Widget[]): Unit[] {
  const units = new Map<string, Unit>();
  for (const { id, place, group, locked } of widgets) {
    if (place.free) continue;
    const key = group ? `group ${group}` : `one ${id}`;
    const unit = units.get(key) ?? { members: [], fixed: false };
    unit.members.push({ id, place });
    unit.fixed ||= !!locked;
    units.set(key, unit);
  }
  return [...units.values()];
}

const placesOf = (unit: Unit) => unit.members.map((m) => m.place);

/** How far to go down until nothing in `others` is in the way. */
function wayDown(places: Place[], others: Place[]): number {
  let dy = 0;
  for (;;) {
    let more = 0;
    for (const p of places)
      for (const o of others)
        if (overlap(shifted(p, 0, dy), o)) more = Math.max(more, bottom(o) - p.y - dy);
    if (!more) return dy;
    dy += more;
  }
}

/** The same upwards, or nothing where the page begins first. */
function wayUp(places: Place[], others: Place[]): number | undefined {
  const top = Math.min(...places.map((p) => p.y));
  let dy = 0;
  for (;;) {
    let more = 0;
    for (const p of places)
      for (const o of others)
        if (overlap(shifted(p, 0, dy), o)) more = Math.max(more, bottom(p) + dy - o.y);
    if (!more) return dy;
    dy -= more;
    if (top + dy < 0) return undefined;
  }
}

/** Keeps a block on the page, whole. */
export function onPage(places: Place[], dx: number, dy: number): [dx: number, dy: number] {
  const all = around(places);
  return [clamp(dx, -all.x, Math.max(-all.x, COLUMNS - right(all))), Math.max(dy, -all.y)];
}

/**
 * The page once `moved` have their new places. Those stay together, and go around what is locked. What is in
 * their way goes to the space that they left, if that is right beside it, and otherwise down.
 *
 * `widgets` is the page as it was before the drag and not as the last step of it left the page. So whatever
 * made room is back in its place as soon as the drag goes elsewhere.
 */
export function makeRoom(
  widgets: Widget[],
  moved: Places,
  {
    gives,
  }: {
    /** The sides that are being pulled, where a neighbour gives up space. */ gives?: string;
  } = {},
): Places {
  const result: Places = new Map(widgets.map((w) => [w.id, moved.get(w.id) ?? w.place]));
  const block = widgets.filter((w) => moved.has(w.id) && !result.get(w.id)!.free);
  const units = unitsOf(widgets.filter((w) => !moved.has(w.id)));
  const locked = units.filter((u) => u.fixed).flatMap(placesOf);

  let places = block.map((w) => result.get(w.id)!);
  if (hits(places, locked)) {
    const down = wayDown(places, locked);
    const up = wayUp(places, locked);
    const dy = up !== undefined && -up < down ? up : down;
    places = places.map((p) => shifted(p, 0, dy));
    block.forEach((w, i) => result.set(w.id, places[i]!));
  }

  const was = block.filter((w) => !w.place.free).map((w) => w.place);
  const left = was.length ? around(was) : undefined;
  const settled = [...places, ...locked];
  const waiting = units
    .filter((u) => !u.fixed)
    .sort((a, b) => {
      const [p, q] = [around(placesOf(a)), around(placesOf(b))];
      return p.y - q.y || p.x - q.x;
    });
  while (waiting.length) {
    const unit = waiting.shift()!;
    let now = placesOf(unit);
    if (hits(now, settled)) {
      const others = [...settled, ...waiting.flatMap(placesOf)];
      now =
        (gives && narrower(now, places, gives, others)) ||
        (!gives && left && besides(now, left, others)) ||
        now.map((p) => shifted(p, 0, wayDown(now, settled)));
      unit.members.forEach((m, i) => result.set(m.id, now[i]!));
    }
    settled.push(...now);
  }
  return result;
}

/** Into the space that was left, where that is right beside it. */
function besides(now: Place[], left: Place, others: Place[]): Place[] | undefined {
  const it = around(now);
  const tries: [number, number][] = [];
  const level = it.x < right(left) && left.x < right(it);
  const inLine = it.y < bottom(left) && left.y < bottom(it);
  if (level) tries.push([0, it.y > left.y ? left.y - it.y : bottom(left) - bottom(it)]);
  if (inLine) tries.push([it.x > left.x ? left.x - it.x : right(left) - right(it), 0]);
  for (const [dx, dy] of tries) {
    if (Math.abs(dy) > left.h || Math.abs(dx) > left.w || it.y + dy < 0) continue;
    const there = now.map((p) => shifted(p, dx, dy));
    if (!hits(there, others)) return there;
  }
  return undefined;
}

/** A neighbour gives up at most half of its size to one that is pulled over it. */
function narrower(
  now: Place[],
  pulled: Place[],
  sides: string,
  others: Place[],
): Place[] | undefined {
  // Of a group, no part is changed on its own.
  const [it, more] = now;
  if (!it || more) return undefined;
  const by = around(pulled);
  const next = { ...it };
  if (sides.includes('e') && it.x < right(by) && by.x < it.x) {
    next.x = right(by);
    next.w = right(it) - next.x;
  } else if (sides.includes('w') && by.x < right(it) && right(it) < right(by)) {
    next.w = by.x - it.x;
  } else if (sides.includes('n') && by.y < bottom(it) && bottom(it) < bottom(by)) {
    next.h = by.y - it.y;
  } else return undefined;
  if (next.w < Math.max(LEAST, it.w / 2) || next.h < Math.max(LEAST, it.h / 2)) return undefined;
  return hits([next], others) ? undefined : [next];
}

/** How near an edge has to be to be snapped to, in columns or rows. One further, and it is the next line of the grid. */
const NEAR = 0.9;
/** How far over the top of a widget something still goes in before it, in rows. */
const BEFORE = 4;

function nearest(at: number[], lines: number[]): number | undefined {
  let best: number | undefined;
  for (const a of at)
    for (const line of lines)
      if (Math.abs(line - a) < Math.min(NEAR, Math.abs(best ?? NEAR))) best = line - a;
  return best;
}

const edgesOf = (others: Place[], way: 'x' | 'y') =>
  others.flatMap((o) => (way === 'x' ? [o.x, right(o)] : [o.y, bottom(o)]));

/** Where a block goes that is dragged by about `dx`, `dy`: to the edges that are near, or else to the grid. */
export function snapped(
  block: Place,
  others: Place[],
  dx: number,
  dy: number,
): [dx: number, dy: number] {
  const [x, y] = [block.x + dx, block.y + dy];
  const sideways = nearest([x, x + block.w], edgesOf(others, 'x'));
  const to = sideways === undefined ? Math.round(dx) : Math.round(dx + sideways);
  // A little over the top of another, it goes in before that one and leaves no gap.
  const before = others
    .filter((o) => block.x + to < right(o) && o.x < block.x + to + block.w)
    .filter((o) => y > o.y && y < o.y + Math.min(BEFORE, o.h / 2))
    .map((o) => o.y);
  if (before.length) return [to, Math.min(...before) - block.y];
  const up = nearest([y, y + block.h], edgesOf(others, 'y'));
  return [to, up === undefined ? Math.round(dy) : Math.round(dy + up)];
}

/** The same for the sides that are pulled. */
export function snappedSides(
  block: Place,
  others: Place[],
  sides: string,
  dx: number,
  dy: number,
): [dx: number, dy: number] {
  const x = (sides.includes('w') ? block.x : right(block)) + dx;
  const y = (sides.includes('n') ? block.y : bottom(block)) + dy;
  return [
    Math.round(dx + (nearest([x], edgesOf(others, 'x')) ?? 0)),
    Math.round(dy + (nearest([y], edgesOf(others, 'y')) ?? 0)),
  ];
}

/** Each takes the place and the size of the other. */
export function swap(a: Widget, b: Widget): Places {
  return new Map([
    [a.id, b.place],
    [b.id, a.place],
  ]);
}

/** Alike enough that one dropped on the other changes places with it, and neither is spoiled by the size. */
export function alike(a: Place, b: Place): boolean {
  const near = (m: number, n: number) => Math.max(m, n) / Math.min(m, n) <= 1.6;
  return near(a.w, b.w) && near(a.h, b.h);
}

/** What is selected, in another size: every part keeps its share of the whole. */
export function resized(places: Places, sides: string, dx: number, dy: number): Places {
  const all = [...places.values()];
  const from = around(all);
  const free = all.every((p) => p.free);
  const round = free ? (n: number) => n : Math.round;
  const leastW = Math.min(from.w, (LEAST * from.w) / Math.min(...all.map((p) => p.w)));
  const leastH = Math.min(from.h, (LEAST * from.h) / Math.min(...all.map((p) => p.h)));
  let [l, t, r, b] = [from.x, from.y, right(from), bottom(from)];
  if (sides.includes('w')) l = clamp(l + dx, 0, r - leastW);
  if (sides.includes('e')) r = clamp(r + dx, l + leastW, Math.max(COLUMNS, r));
  if (sides.includes('n')) t = clamp(t + dy, 0, b - leastH);
  if (sides.includes('s')) b = Math.max(b + dy, t + leastH);
  const [sx, sy] = [(r - l) / from.w, (b - t) / from.h];
  const next: Places = new Map();
  for (const [id, p] of places) {
    const x = round(l + (p.x - from.x) * sx);
    const y = round(t + (p.y - from.y) * sy);
    next.set(id, {
      ...p,
      x,
      y,
      w: Math.max(LEAST, round(l + (right(p) - from.x) * sx) - x),
      h: Math.max(LEAST, round(t + (bottom(p) - from.y) * sy) - y),
    });
  }
  return next;
}

export type Side = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** Lines them up. Two that would then be over each other go one below the other. */
export function align(widgets: Widget[], ids: ReadonlySet<string>, side: Side): Places {
  const chosen = widgets.filter((w) => ids.has(w.id) && !w.locked);
  const all = around(chosen.map((w) => w.place));
  const to = (p: Place): Place => {
    const round = p.free ? (n: number) => n : Math.round;
    switch (side) {
      case 'left':
        return { ...p, x: all.x };
      case 'center':
        return { ...p, x: round(all.x + (all.w - p.w) / 2) };
      case 'right':
        return { ...p, x: right(all) - p.w };
      case 'top':
        return { ...p, y: all.y };
      case 'middle':
        return { ...p, y: round(all.y + (all.h - p.h) / 2) };
      case 'bottom':
        return { ...p, y: bottom(all) - p.h };
    }
  };
  return together(widgets, new Map(chosen.map((w) => [w.id, to(w.place)])));
}

/** The same space between them, from the first to the last. */
export function spread(widgets: Widget[], ids: ReadonlySet<string>, way: 'x' | 'y'): Places {
  const size = way === 'x' ? 'w' : 'h';
  const chosen = widgets
    .filter((w) => ids.has(w.id) && !w.locked)
    .sort((a, b) => a.place[way] - b.place[way]);
  const all = around(chosen.map((w) => w.place));
  const space =
    (all[size] - chosen.reduce((sum, w) => sum + w.place[size], 0)) / (chosen.length - 1);
  let at = all[way];
  const next: Places = new Map();
  for (const w of chosen) {
    next.set(w.id, { ...w.place, [way]: w.place.free ? at : Math.round(at) });
    at += w.place[size] + space;
  }
  return together(widgets, next);
}

/** New places that may be over each other: those lower on the page go down first, and then the rest makes room. */
function together(widgets: Widget[], next: Places): Places {
  const done: Place[] = [];
  const placed: Places = new Map();
  const order = readingOrder([...next].map(([id, place]) => ({ id, place })));
  for (const { id, place } of order) {
    const at = place.free ? place : shifted(place, 0, wayDown([place], done));
    if (!at.free) done.push(at);
    placed.set(id, at);
  }
  return makeRoom(widgets, placed);
}

// --- Tidy ---

type Item = { id: string; place: Place };

/** How much of its size a widget may be over a line that still counts as one between two rows or columns. */
const OVER = 0.25;

/**
 * Splits a page at the line that the fewest widgets are over: into rows, or columns. Pages that people make are
 * nearly always rows of columns of rows, and so on, however unevenly they were placed.
 */
function split(items: Item[], way: 'x' | 'y'): [Item[], Item[]] | undefined {
  const size = way === 'x' ? 'w' : 'h';
  let best: { over: number; halves: [Item[], Item[]] } | undefined;
  for (const line of new Set(items.flatMap(({ place: p }) => [p[way], p[way] + p[size]]))) {
    const halves: [Item[], Item[]] = [[], []];
    let over = 0;
    for (const item of items) {
      const [from, length] = [item.place[way], item.place[size]];
      const before = clamp((line - from) / length, 0, 1);
      over = Math.max(over, Math.min(before, 1 - before));
      halves[before > 0.5 ? 0 : 1].push(item);
    }
    if (!halves[0].length || !halves[1].length || over > OVER) continue;
    if (!best || over < best.over) best = { over, halves };
  }
  return best?.halves;
}

/** All rows, or all columns, one after the other. */
function splits(items: Item[], way: 'x' | 'y'): Item[][] {
  const halves = split(items, way);
  return halves ? halves.flatMap((half) => splits(half, way)) : [items];
}

/** From this share on, what stands in a space is made to fill it. A small one alone keeps its size. */
const FILLS = 0.6;

/** Whole numbers with the given sum, each as near to its share as can be. */
function shares(sizes: number[], total: number): number[] {
  const sum = sizes.reduce((a, b) => a + b, 0);
  let [exact, given] = [0, 0];
  return sizes.map((size) => {
    exact += (size / sum) * total;
    const next = Math.round(exact) - given;
    given += next;
    return next;
  });
}

/** Lays `items` out in a space that starts at `x`, `y`, and says how high they came to be. */
function lay(items: Item[], x: number, y: number, w: number, out: Places, h?: number): number {
  const [one, more] = items;
  if (one && !more) {
    const p = one.place;
    const width = p.w >= w * FILLS ? w : Math.max(LEAST, Math.round(p.w));
    const own = Math.max(LEAST, Math.round(p.h));
    const height = h && own >= h * FILLS ? h : own;
    out.set(one.id, { x, y, w: Math.min(width, w), h: height });
    return height;
  }
  const rows = splits(items, 'y');
  if (rows.length > 1) {
    const heights = rows.map((row) => lay(row, x, 0, w, new Map()));
    const sum = heights.reduce((a, b) => a + b, 0);
    const wanted = h && sum >= h * FILLS ? shares(heights, h) : heights;
    // A row can need more than its share.
    const fits = wanted.every((each) => each >= LEAST);
    let at = y;
    rows.forEach((row, i) => {
      at += lay(row, x, at, w, out, h && fits ? wanted[i] : heights[i]);
    });
    return at - y;
  }
  const columns = splits(items, 'x');
  if (columns.length > 1) {
    const natural = columns.map((c) => Math.round(around(c.map((i) => i.place)).w));
    const sum = natural.reduce((a, b) => a + b, 0);
    let widths = sum >= w * FILLS ? shares(natural, w) : natural;
    if (widths.some((each) => each < LEAST))
      widths = shares(
        columns.map(() => 1),
        w,
      );
    const lefts = widths.map((_, i) => x + widths.slice(0, i).reduce((a, b) => a + b, 0));
    const heights = columns.map((c, i) => lay(c, lefts[i]!, 0, widths[i]!, new Map()));
    const height = Math.max(h ?? 0, ...heights);
    const tall = columns.map((c, i) => lay(c, lefts[i]!, y, widths[i]!, out, height));
    return Math.max(...tall);
  }
  // Neither rows nor columns, such as four around a fifth. They keep their places, and only lose the space above.
  const top = Math.min(...items.map((i) => i.place.y));
  const from = Math.min(...items.map((i) => i.place.x));
  const done: Place[] = [];
  for (const { id, place: p } of readingOrder(items)) {
    const width = clamp(Math.round(p.w), LEAST, w);
    const at: Place = {
      x: x + clamp(Math.round(p.x - from), 0, w - width),
      y: y + Math.round(p.y - top),
      w: width,
      h: Math.max(LEAST, Math.round(p.h)),
    };
    const placed = shifted(at, 0, wayDown([at], done));
    done.push(placed);
    out.set(id, placed);
  }
  return Math.max(...done.map(bottom)) - y;
}

/** Even rows and columns without gaps, in the order that the page has. What is locked stays where it is. */
export function tidy(widgets: Widget[]): Places {
  // On a page with no rows at first, some can show once it is a little tidier. So pressing Tidy again does nothing.
  let next = tidied(widgets);
  for (let pass = 0; pass < 8; pass++) {
    const page = widgets.map((w) => ({ ...w, place: next.get(w.id)! }));
    const again = tidied(page);
    if (!changed(page, again).size) break;
    next = again;
  }
  return next;
}

function tidied(widgets: Widget[]): Places {
  const loose = widgets.filter((w) => !w.locked);
  const next: Places = new Map();
  if (loose.length) lay(loose, 0, 0, COLUMNS, next);
  const placed: Places = new Map(widgets.filter((w) => w.locked).map((w) => [w.id, w.place]));
  const done = [...placed.values()].filter((p) => !p.free);
  for (const { id, place } of readingOrder([...next].map(([id, place]) => ({ id, place })))) {
    const at = shifted(place, 0, wayDown([place], done));
    done.push(at);
    placed.set(id, at);
  }
  return placed;
}

// --- In a narrow window ---

/** Up to this many pixels the page is laid out anew, since a quarter of it would be too narrow to read. */
export const NARROW = 680;
/** Up to this many, everything is below everything else. */
const SLIM = 420;

/** The page in a narrow window: in reading order, each at least twice as wide a share. Nothing of it is kept. */
export function reflow(widgets: Widget[], width: number): Places {
  const next: Places = new Map();
  let line: Widget[] = [];
  let y = 0;
  const wide = (w: Widget) =>
    width <= SLIM || w.place.w > COLUMNS / 3 ? COLUMNS : w.place.w > COLUMNS / 8 ? 24 : 16;
  const flush = () => {
    if (!line.length) return;
    const widths = shares(line.map(wide), COLUMNS);
    const h = Math.max(...line.map((w) => Math.ceil(w.place.h)));
    let x = 0;
    line.forEach((w, i) => {
      next.set(w.id, { x, y, w: widths[i]!, h });
      x += widths[i]!;
    });
    y += h;
    line = [];
  };
  for (const w of readingOrder(widgets)) {
    if (line.reduce((sum, o) => sum + wide(o), 0) + wide(w) > COLUMNS) flush();
    line.push(w);
  }
  flush();
  return next;
}

/** The nearest widget on a side: the one that shares the most of that edge, and of those the closest. */
export function neighbour(
  places: Places,
  id: string,
  side: 'left' | 'right' | 'up' | 'down',
): string | undefined {
  const it = places.get(id);
  if (!it) return undefined;
  const across = side === 'left' || side === 'right';
  let best: { id: string; far: number; shared: number } | undefined;
  for (const [other, p] of places) {
    if (other === id) continue;
    const far =
      side === 'left'
        ? it.x - right(p)
        : side === 'right'
          ? p.x - right(it)
          : side === 'up'
            ? it.y - bottom(p)
            : p.y - bottom(it);
    const shared = across
      ? Math.min(bottom(it), bottom(p)) - Math.max(it.y, p.y)
      : Math.min(right(it), right(p)) - Math.max(it.x, p.x);
    if (far < 0 || shared <= 0) continue;
    if (!best || far < best.far || (far === best.far && shared > best.shared))
      best = { id: other, far, shared };
  }
  return best?.id;
}

/** Only what is not where it was. */
export function changed(widgets: Widget[], next: Places): Places {
  return new Map(
    widgets.flatMap((w) => {
      const place = next.get(w.id);
      return place && !samePlace(place, w.place) ? [[w.id, place] as const] : [];
    }),
  );
}
