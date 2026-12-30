// What somebody clicked, step by step. It is plain data that belongs to one reader and is never in a file. Every
// function gives new data and changes nothing. Where nothing happens, the same object comes back.
import { isIn, markKey, partKey, trailOf, type Level, type Mark, type Part } from './mark.ts';

/** A bar that shows what is in it. */
export interface Opened {
  part: Part;
  into: Level;
  /** What was picked when it was opened, which is what the page shows until something in it is picked. */
  mark: Mark;
  above?: Opened;
}

/** What is picked on one widget. */
export interface Picked {
  widget: string;
  /** At least one. Any of them holds. */
  marks: Mark[];
  open?: Opened;
}

export interface Clicks {
  now: Picked[];
  /** What was picked before each step, the oldest first. */
  past: Picked[][];
}

export const NOTHING: Clicks = { now: [], past: [] };

const MOST_STEPS = 100;

export const openedOf = (picked: Picked | undefined): Opened[] => {
  const all: Opened[] = [];
  for (let one = picked?.open; one; one = one.above) all.unshift(one);
  return all;
};

const stepKey = (now: Picked[]): string =>
  JSON.stringify(
    now.map((one) => [
      one.widget,
      one.marks.map(markKey),
      openedOf(one).map((open) => partKey(open.part)),
    ]),
  );

function step(clicks: Clicks, now: Picked[]): Clicks {
  if (stepKey(now) === stepKey(clicks.now)) return clicks;
  return { now, past: [...clicks.past, clicks.now].slice(-MOST_STEPS) };
}

/** A widget keeps its place among the filters. One without marks goes. */
const put = (now: Picked[], next: Picked): Picked[] => {
  const all = now.some((one) => one.widget === next.widget)
    ? now.map((one) => (one.widget === next.widget ? next : one))
    : [...now, next];
  return all.filter((one) => one.marks.length > 0);
};

/** Only what the widget still shows: what is in a closed bar cannot be picked. */
function seen(widget: string, marks: Mark[], open: Opened | undefined): Picked {
  const shown = new Set(openedOf({ widget, marks, open }).map((one) => partKey(one.part)));
  const left = marks.filter((mark) =>
    mark.every((part) => !part.under || shown.has(partKey(part.under))),
  );
  return { widget, marks: left.length || !open ? left : [open.mark], open };
}

/**
 * A click, or Enter, on something that a widget shows. The first one picks it and the next one opens it, however
 * long after. `next` says what a mark opens into. With `add`, for Ctrl, it is one more, or one less.
 */
export function click(
  clicks: Clicks,
  widget: string,
  mark: Mark,
  next: (mark: Mark, open: Opened | undefined) => { part: Part; into: Level } | undefined,
  add = false,
): Clicks {
  const canPick = mark.every(
    ({ value }) => value === null || typeof value !== 'object' || !('error' in value),
  );
  if (!mark.length || !canPick) return clicks;
  const own = clicks.now.find((one) => one.widget === widget);
  const { marks = [], open } = own ?? {};
  const key = markKey(mark);
  const isPicked = marks.some((one) => markKey(one) === key);
  if (add) {
    const others = marks.filter((one) => (isPicked ? markKey(one) !== key : !isIn(mark, one)));
    const now = put(clicks.now, seen(widget, isPicked ? others : [...others, mark], open));
    return step(clicks, now);
  }
  if (!isPicked || marks.length > 1)
    return step(clicks, put(clicks.now, { widget, marks: [mark], open }));

  const down = next(mark, open);
  if (!down) return clicks;
  const above =
    down.part.under && openedOf(own).find((one) => partKey(one.part) === partKey(down.part.under!));
  return step(
    clicks,
    put(clicks.now, { widget, marks: [mark], open: { ...down, mark, ...(above && { above }) } }),
  );
}

/** Escape: one step back. */
export function back(clicks: Clicks): Clicks {
  const now = clicks.past.at(-1);
  return now ? { now, past: clicks.past.slice(0, -1) } : clicks;
}

/** Going back somewhere else than at the end: every step is as if it had not been there. */
function rewrite(clicks: Clicks, change: (picked: Picked) => Picked): Clicks {
  const all = [...clicks.past, clicks.now].map((now) =>
    now.map(change).filter((one) => one.marks.length > 0),
  );
  const steps = all.filter((now, i) => i === 0 || stepKey(now) !== stepKey(all[i - 1]!));
  const now = steps.pop()!;
  return stepKey(now) === stepKey(clicks.now) && steps.length === clicks.past.length
    ? clicks
    : { now, past: steps };
}

/** The x on a filter. Inside an opened bar, that whole bar is picked again. */
export function remove(clicks: Clicks, widget: string, mark: Mark): Clicks {
  const key = markKey(mark);
  return rewrite(clicks, (picked) => {
    if (picked.widget !== widget) return picked;
    const closed = openedOf(picked).find((one) => markKey(one.mark) === key);
    const marks = picked.marks.filter((one) => markKey(one) !== key);
    return seen(widget, marks, closed ? closed.above : picked.open);
  });
}

/** Close an opened bar, by the path above the chart. It stays picked. */
export function close(clicks: Clicks, widget: string, part: Part): Clicks {
  const key = partKey(part);
  return rewrite(clicks, (picked) => {
    if (picked.widget !== widget) return picked;
    const closed = openedOf(picked).find((one) => partKey(one.part) === key);
    if (!closed) return picked;
    const { marks } = seen(widget, picked.marks, closed.above);
    // The bar itself, unless something beside it is picked.
    const isBeside = picked.marks.some((mark) => marks.includes(mark));
    return { widget, marks: isBeside ? marks : [closed.mark], open: closed.above };
  });
}

/** Clear all. */
export const clear = (clicks: Clicks): Clicks =>
  clicks.now.length || clicks.past.length ? NOTHING : clicks;

/** Without what no longer fits, after a widget went or is divided by something else. */
export function fitting(clicks: Clicks, fits: (widget: string, level: Level) => boolean): Clicks {
  return rewrite(clicks, (picked) => {
    const { widget } = picked;
    const isThere = (part: Part) => fits(widget, trailOf(part)[0]!.level);
    const marks = picked.marks.filter((mark) => mark.every(isThere));
    const gone = openedOf(picked).find((one) => !one.mark.every(isThere));
    return seen(widget, marks, gone ? gone.above : picked.open);
  });
}
