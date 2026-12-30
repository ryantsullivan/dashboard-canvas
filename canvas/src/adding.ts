// Widgets that come onto a page: what is copied and pasted, and where something new goes.
import {
  COLUMNS,
  makeRoom,
  readingOrder,
  type Place,
  type Places,
  type Widget,
} from '@dashboard-canvas/board';
import type { Shown } from './widgets';

/** The name that a copy carries itself under in the clipboard. */
export const CLIPBOARD = 'dashboard-canvas';

/** A point of the page, in columns and rows. */
export interface Spot {
  x: number;
  y: number;
}

const right = (p: Place) => p.x + p.w;
const bottom = (p: Place) => p.y + p.h;
const overlap = (a: Place, b: Place) =>
  a.x < right(b) && b.x < right(a) && a.y < bottom(b) && b.y < bottom(a);

/**
 * Where new widgets go, with the places of those that make room. That is at the `spot` where somebody asked for
 * them, or where they were on the page that they come from, as long as nothing is there. Otherwise it is under
 * `under`, which are the selected ones, or at the end of the page.
 */
export function placesFor(
  there: Widget[],
  news: Widget[],
  { spot, under = [], stay }: { spot?: Spot | null; under?: Place[]; stay?: boolean } = {},
): Places {
  const all = news.map((one) => one.place);
  const [left, top] = [Math.min(...all.map((p) => p.x)), Math.min(...all.map((p) => p.y))];
  const most = Math.max(...all.map(right));
  const grid = there.map((one) => one.place).filter((p) => !p.free);
  // One that is placed freely may lie over the others, but not hide its own original.
  const isFree = (p: Place) =>
    p.free
      ? !there.some((one) => one.place.free && one.place.x === p.x && one.place.y === p.y)
      : !grid.some((other) => overlap(p, other));
  let [dx, dy] = [0, 0];
  if (spot) [dx, dy] = [spot.x - left, spot.y - top];
  else if (!stay || !all.every(isFree)) {
    if (stay && all.every((p) => p.free)) {
      while (!all.every((p) => isFree({ ...p, x: p.x + dx, y: p.y + dy })))
        [dx, dy] = [dx + 1, dy + 1];
    } else if (under.length) {
      dy = Math.ceil(Math.max(...under.map(bottom))) - top;
      if (!stay) dx = Math.floor(Math.min(...under.map((p) => p.x))) - left;
    } else dy = Math.ceil(Math.max(0, ...there.map((one) => bottom(one.place)))) - top;
  }
  dx = Math.max(-left, Math.min(dx, COLUMNS - most));
  dy = Math.max(-top, dy);
  const isGrid = all.some((p) => !p.free);
  if (isGrid) [dx, dy] = [Math.round(dx), Math.round(dy)];

  // The new ones that are placed freely stay in their order, in front of what is there.
  const front = Math.max(0, ...there.map((one) => one.place.layer ?? 0)) + 1;
  const lowest = Math.min(...all.filter((p) => p.free).map((p) => p.layer ?? 0));
  const moved: Places = new Map(
    news.map(({ id, place }) => [
      id,
      {
        ...place,
        x: place.x + dx,
        y: place.y + dy,
        ...(place.free && { layer: front + (place.layer ?? 0) - lowest }),
      },
    ]),
  );
  return makeRoom([...there, ...news.map((one) => ({ ...one, place: moved.get(one.id)! }))], moved);
}

/** What other programs get of some widgets: their words, in the order that they are read. */
export const wordsFor = (widgets: Shown[]): string =>
  readingOrder(widgets)
    .map(({ fields: { title, sentence, words } }) =>
      [title, sentence, words].filter((one) => typeof one === 'string' && one).join('\n'),
    )
    .filter(Boolean)
    .join('\n\n');

type Fields = Record<string, unknown>;

/** Widgets as they travel in the clipboard: as in their files, without the page that they are on. */
export const forClipboard = (widgets: Shown[]): string =>
  JSON.stringify(
    readingOrder(widgets).map(({ fields: { page: _page, ...fields }, place, group }) => ({
      ...fields,
      place,
      ...(group && { group }),
    })),
  );

function placeIn(value: unknown): Place | null {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y, w, h, free, layer } = value as Place;
  if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w < 4 || h < 4) return null;
  if (x + w > COLUMNS) return null;
  return {
    ...{ x, y, w, h },
    ...(free === true && { free, ...(Number.isFinite(layer) && { layer }) }),
  };
}

/** The widgets in a clipboard, with new ids. Null where that is not what it holds. */
export function fromCopy(copied: string, newId: (kind: string) => string): Shown[] | null {
  let all: unknown;
  try {
    all = JSON.parse(copied);
  } catch {
    return null;
  }
  if (!Array.isArray(all) || !all.length) return null;
  const found = (all as Fields[]).map((one) => ({ ...one, place: placeIn(one?.place) }) as Fields);
  if (!found.every((one) => one.place && typeof one.type === 'string')) return null;
  const sizes = new Map<unknown, number>();
  for (const { group } of found) sizes.set(group, (sizes.get(group) ?? 0) + 1);
  const groups = new Map<unknown, string>();
  return found.map(({ place, group, locked: _locked, page: _page, ...fields }) => {
    // One part of a group that was copied alone is in no group.
    const isGrouped = typeof group === 'string' && group && sizes.get(group)! > 1;
    if (isGrouped && !groups.has(group)) groups.set(group, newId('group'));
    const id = newId('widget');
    return {
      id,
      name: id,
      place: place as Place,
      fields,
      ...(isGrouped && { group: groups.get(group)! }),
    };
  });
}
