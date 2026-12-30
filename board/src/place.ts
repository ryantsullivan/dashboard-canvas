// Where a widget is, in columns and rows of the grid.

/** Across the page. Halves, thirds, quarters, sixths, eighths and twelfths are all whole numbers. */
export const COLUMNS = 48;
/** How high a row is, in pixels. */
export const ROW = 16;
/** The space between two widgets that touch on the grid, in pixels. */
export const GAP = 12;
/** The smallest widget, in columns and in rows. */
export const LEAST = 4;

export interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Placed anywhere, over the others: nothing makes room for it, and it makes room for nothing. */
  free?: boolean;
  /** Of two that are placed freely, the one with the higher number is in front. Without one it is 0. */
  layer?: number;
}

/** What the board knows of a widget. What it shows is no business of the board. */
export interface Widget {
  id: string;
  /** What people call it, as a screen reader says it. */
  name: string;
  place: Place;
  /** Widgets with the same one are selected and moved together. */
  group?: string;
  /** It stays where it is, whatever is moved around it. */
  locked?: boolean;
}

/** A box in pixels, from the top left of the board. */
export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const right = (p: Place) => p.x + p.w;
export const bottom = (p: Place) => p.y + p.h;

export const samePlace = (a: Place, b: Place) =>
  a.x === b.x &&
  a.y === b.y &&
  a.w === b.w &&
  a.h === b.h &&
  !a.free === !b.free &&
  (a.layer ?? 0) === (b.layer ?? 0);

export const overlap = (a: Place, b: Place) =>
  a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a);

/** The place around several. */
export function around(places: Place[]): Place {
  const x = Math.min(...places.map((p) => p.x));
  const y = Math.min(...places.map((p) => p.y));
  return {
    x,
    y,
    w: Math.max(...places.map(right)) - x,
    h: Math.max(...places.map(bottom)) - y,
  };
}

export const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high));

/** A number as it is kept for a widget that is placed freely. */
export const fine = (n: number) => Math.round(n * 100) / 100;

/** Its box on a board that is `width` pixels wide. On whole pixels, so that words stay sharp. */
export function toPixels(p: Place, width: number): Rect {
  const column = width / COLUMNS;
  const left = Math.round(p.x * column + GAP / 2);
  const top = Math.round(p.y * ROW + GAP / 2);
  return {
    left,
    top,
    width: Math.round(right(p) * column - GAP / 2) - left,
    height: Math.round(bottom(p) * ROW - GAP / 2) - top,
  };
}

/** As people read a page: from the top, and from the left where two start about level. */
export function readingOrder<T extends { place: Place }>(widgets: T[]): T[] {
  const left = [...widgets].sort((a, b) => a.place.y - b.place.y || a.place.x - b.place.x);
  const all: T[] = [];
  while (left.length) {
    const first = left[0]!;
    const level = first.place.y + Math.min(first.place.h / 2, LEAST);
    const line = left.filter((w) => w.place.y < level).sort((a, b) => a.place.x - b.place.x);
    all.push(...line);
    for (const w of line) left.splice(left.indexOf(w), 1);
  }
  return all;
}
