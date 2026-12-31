// The tables of a model and the links between them, for the picture of both: what each table shows, where it stands,
// and what a new link would be. The metrics engine says how a link fits the rows, so nothing here counts them.
import type { MetricLink } from '@canvas/design/metrics';
import type { ModelView } from '@canvas/design/model';
import { joinField, splitField } from './formula.ts';
import { CALENDAR, type TableShape } from './naming.ts';

const alike = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export interface TableIn {
  /** What an edit calls its line. */
  key: string;
  name: string;
  from?: string;
  /** The field that the calendar goes by, where the line names one. */
  date?: string;
  /** Null while its rows are not there. */
  columns: TableShape['columns'] | null;
}

export interface LinkIn {
  key: string;
  from: string[];
  to: string[];
  /** A row of either table can match several of the other. Without it, each row of the first matches one. */
  both?: boolean;
  /** How it fits the rows. */
  fits?: MetricLink;
}

/** The parts of the lines of one sort, with the keys that edits call them by. */
export const partsIn = <T>(view: ModelView, sort: string): { key: string; parts: T }[] =>
  view.lines.flatMap((line) =>
    line.sort === sort && line.parts && sort in line.parts
      ? [{ key: line.key, parts: (line.parts as Record<string, unknown>)[sort] as T }]
      : [],
  );

export const tablesIn = (view: ModelView, shapes: TableShape[]): TableIn[] =>
  partsIn<{ name: string; from?: string; date?: string }>(view, 'table').map(({ key, parts }) => ({
    key,
    ...parts,
    columns: shapes.find(({ name }) => alike(name, parts.name))?.columns ?? null,
  }));

/** The table of one side of a link. A part of the calendar can stand beside its fields. */
export const tableOfSide = (fields: string[]): string =>
  fields.map((field) => splitField(field).table).find((table) => table !== CALENDAR) ?? '';

const isSame = (a: string[], b: string[]) =>
  a.length === b.length && a.every((field, at) => alike(field, b[at]!));

export const findLink = (links: LinkIn[], from: string[], to: string[]): LinkIn | undefined =>
  links.find((one) => isSame(one.from, from) && isSame(one.to, to));

/** The panel of a plain field, which has no line of its own. */
export const columnKeyOf = (field: string): string => `in ${field}`;
/** The panel of a link, by its fields. It is the same one before and after the link is saved. */
export const linkKeyOf = ({ from, to }: Pick<LinkIn, 'from' | 'to'>): string =>
  `between ${JSON.stringify([from, to])}`;
export function linkInKey(key: string): Pick<LinkIn, 'from' | 'to'> | null {
  if (!key.startsWith('between ')) return null;
  const [from, to] = JSON.parse(key.slice('between '.length)) as [string[], string[]];
  return { from, to };
}

type Way = [from: string, to: string];
type Sides = Pick<LinkIn, 'from' | 'to' | 'both'>;
const waysOf = (links: Sides[]): Way[] =>
  links.map(({ from, to }) => [tableOfSide(from).toLowerCase(), tableOfSide(to).toLowerCase()]);
/** From many rows to one. */
const plainOf = (links: Sides[]): Way[] => waysOf(links.filter(({ both }) => !both));
const bothOf = (links: Sides[]): Way[] =>
  waysOf(links.filter(({ both }) => both)).flatMap(([a, b]): Way[] => [
    [a, b],
    [b, a],
  ]);

/**
 * Two tables between which numbers could go in two ways, as the engine counts them: over links that lead to one row
 * where it can, and otherwise over all of them.
 */
function twoWays(links: Sides[]): Way | null {
  const [plain, both] = [plainOf(links), bothOf(links)];
  if (!both.length) return null;
  const count = (at: string, to: string, ways: Way[], seen: string[]): number =>
    at === to
      ? 1
      : ways
          .filter(([a, b]) => a === at && !seen.includes(b))
          .reduce((sum, [, b]) => sum + count(b, to, ways, [...seen, b]), 0);
  const names = [...new Set([...plain, ...both].flat())];
  const beside = both.find(([from, to]) => reach(from, plain).has(to));
  if (beside) return beside;
  for (const from of names) {
    const own = reach(from, plain);
    for (const to of names)
      if (!own.has(to) && count(from, to, [...plain, ...both], [from]) > 1) return [from, to];
  }
  return null;
}

/** Everything that a table leads to, itself included. */
function reach(from: string, ways: Way[]): Set<string> {
  const found = new Set([from]);
  for (const table of found) for (const [a, b] of ways) if (a === table) found.add(b);
  return found;
}

/**
 * Why two tables cannot be linked as well, or null. A table that leads to another in two ways could give two answers,
 * and the engine refuses such a question. So it is said here, before there is one.
 */
export function linkProblem(
  links: LinkIn[],
  from: string[],
  to: string[],
  both = false,
): string | null {
  const [a, b] = [tableOfSide(from), tableOfSide(to)];
  if (alike(a, b)) return 'A table cannot be linked to itself.';
  const ways = plainOf(links);
  const [low, high] = [a.toLowerCase(), b.toLowerCase()];
  if (waysOf(links).some(([x, y]) => (x === low && y === high) || (x === high && y === low)))
    return `${a} and ${b} are linked already.`;
  if (reach(high, ways).has(low)) return `${b} leads to ${a} already, through other tables.`;
  const names = new Map(
    links
      .flatMap((one) => [one.from, one.to].map(tableOfSide))
      .map((one) => [one.toLowerCase(), one]),
  );
  names.set(low, a).set(high, b);
  if (both && reach(low, ways).has(high))
    return `${a} leads to ${b} already, through other tables.`;
  const twice = twoWays([...links, { from, to, both }]);
  if (twice && !twoWays(links))
    return `${names.get(twice[0])} would lead to ${names.get(twice[1])} in two ways, and they could give different answers.`;
  if (both) return null;
  const beyond = reach(high, ways);
  for (const [table] of names) {
    const own = reach(table, ways);
    if (!own.has(low)) continue;
    const twice = [...beyond].find((one) => own.has(one));
    if (twice)
      return `${names.get(table)} would lead to ${names.get(twice)} in two ways, and they could give different answers.`;
  }
  return null;
}

/** What a new link becomes: its fields from the many rows to the one, or why it cannot be. */
export type Linked =
  | { from: string[]; to: string[]; both?: true }
  | { problem: string }
  /** Both have a value more than once, so it takes another field to tell their rows apart, or a row can match several. */
  | { repeats: string };

/**
 * Two fields that mean the same, in whichever order somebody picked them. The rows say which table has each value once.
 * Where both do, the link leads to the one that has a match for more of the other's rows.
 */
export function linkOf(
  one: string[],
  other: string[],
  links: LinkIn[],
  fit: (from: string[], to: string[]) => MetricLink | null,
): Linked {
  const ways = (
    [
      [one, other],
      [other, one],
    ] as const
  ).map(([from, to]) => {
    const problem = linkProblem(links, [...from], [...to]);
    return {
      from: [...from],
      to: [...to],
      problem,
      fits: problem ? null : fit([...from], [...to]),
    };
  });
  const matched = (fits: MetricLink) => (fits.rows ? 1 - fits.unmatched / fits.rows : 1);
  const good = ways
    .filter(({ fits }) => fits && !fits.problem)
    .sort((a, b) => matched(b.fits!) - matched(a.fits!) || b.fits!.rows - a.fits!.rows);
  if (good[0]) return { from: good[0].from, to: good[0].to };
  const repeats = ways.find(({ fits }) => fits?.problem?.code === 'repeated_key');
  if (repeats) return { repeats: saysOnce(repeats.fits!.problem!.message) };
  const [first] = ways
    .map(({ problem, fits }) => problem ?? fits?.problem?.message)
    .filter(Boolean);
  return { problem: first ?? 'These two fields cannot be linked.' };
}

/** Two fields of which a row of either table can match several of the other. */
export function severalOf(from: string[], to: string[], links: LinkIn[]): Linked {
  if ([...from, ...to].some((field) => splitField(field).table === CALENDAR))
    return { problem: 'The calendar has each day once, so a row cannot match several.' };
  const problem = linkProblem(links, from, to, true);
  return problem ? { problem } : { from, to, both: true };
}

/** The engine's words, without how it is written in the model file. The panel has a button for that. */
export const saysOnce = (message: string): string => message.replace(/ If a row can .*$/, '');

// Where the tables stand.

export const WIDTH = 224;
export const HEAD = 44;
export const ROW = 28;
/** The space under the last field. */
export const FOOT = 8;
const GAP_X = 144;
const GAP_Y = 32;
const EDGE = 32;
/** A table shows this many of its fields until somebody wants all of them. */
const FEW = 6;

export type Spot = { x: number; y: number };

/** The fields that a card shows: those with a link always, and the first others. */
export function shownOf(table: TableIn, links: LinkIn[], isWhole: boolean): TableShape['columns'] {
  const all = table.columns ?? [];
  if (isWhole || all.length <= FEW + 1) return all;
  const own = new Set(
    links.flatMap(({ from, to }) => [...from, ...to]).map((one) => one.toLowerCase()),
  );
  const isLinked = ({ name }: { name: string }) =>
    own.has(joinField(table.name, name).toLowerCase());
  let room = FEW - all.filter(isLinked).length;
  return all.filter((column) => isLinked(column) || room-- > 0);
}

export const heightOf = (rows: number): number => HEAD + rows * ROW + FOOT;

/**
 * Each table left of those that it leads to, near the ones that it is linked to, and those without a link in a row below.
 * The same model always looks the same.
 */
export function arranged(
  tables: { name: string; height: number }[],
  links: LinkIn[],
): Map<string, Spot> {
  const has = new Set(tables.map(({ name }) => name.toLowerCase()));
  const ways = waysOf(links).filter(([a, b]) => a !== b && has.has(a) && has.has(b));
  const linked = new Set(ways.flat());
  const depth = new Map([...linked].map((name) => [name, 0]));
  // A model that somebody wrote can go around in a circle, so it ends after as many steps as there are tables.
  for (let step = 0; step < tables.length; step += 1)
    for (const [a, b] of ways)
      depth.set(b, Math.min(tables.length, Math.max(depth.get(b)!, depth.get(a)! + 1)));
  // What nothing leads to stands right before the first table that it leads to.
  for (const name of linked) {
    const next = ways.filter(([a]) => a === name).map(([, b]) => depth.get(b)!);
    if (next.length && !ways.some(([, b]) => b === name)) depth.set(name, Math.min(...next) - 1);
  }
  const columns = [...new Set(depth.values())]
    .sort((a, b) => a - b)
    .map((at) => tables.filter(({ name }) => depth.get(name.toLowerCase()) === at));
  const spots = new Map<string, Spot>();
  const tall = (all: typeof tables) =>
    all.reduce((sum, { height }) => sum + height + GAP_Y, -GAP_Y);
  const most = Math.max(0, ...columns.map(tall));
  const middle = new Map<string, number>();
  columns.forEach((column, at) => {
    const near = ({ name }: { name: string }) => {
      const own = ways
        .flatMap(([a, b]) => (b === name.toLowerCase() ? [middle.get(a)] : []))
        .filter((y) => y !== undefined);
      return own.length ? own.reduce((a, b) => a + b, 0) / own.length : 0;
    };
    let y = EDGE + (most - tall(column)) / 2;
    for (const table of [...column].sort((a, b) => near(a) - near(b))) {
      spots.set(table.name, { x: EDGE + at * (WIDTH + GAP_X), y: Math.round(y) });
      middle.set(table.name.toLowerCase(), y + table.height / 2);
      y += table.height + GAP_Y;
    }
  });
  const alone = tables.filter(({ name }) => !linked.has(name.toLowerCase()));
  const perRow = Math.max(3, columns.length);
  let y = EDGE + (columns.length ? most + 2 * GAP_Y : 0);
  for (let from = 0; from < alone.length; from += perRow) {
    const row = alone.slice(from, from + perRow);
    row.forEach(({ name }, at) => spots.set(name, { x: EDGE + at * (WIDTH + GAP_X / 2), y }));
    y += Math.max(...row.map(({ height }) => height)) + GAP_Y;
  }
  return spots;
}

/** The line between two fields: where it begins and ends, its middle, and its path. */
export function lineBetween(
  from: Spot,
  to: Spot,
): { path: string; ends: [Spot, Spot]; middle: Spot } {
  const isRight = to.x >= from.x + WIDTH;
  const isLeft = from.x >= to.x + WIDTH;
  const a = { x: isLeft ? from.x : from.x + WIDTH, y: from.y };
  const b = { x: isRight ? to.x : to.x + WIDTH, y: to.y };
  // One above the other, it goes around their right side.
  const [out, into] = [isLeft ? -1 : 1, isRight ? -1 : 1];
  const bend = isRight || isLeft ? Math.max(48, Math.abs(b.x - a.x) / 2) : 72;
  const [c, d] = [a.x + out * bend, b.x + into * bend];
  return {
    path: `M ${a.x} ${a.y} C ${c} ${a.y}, ${d} ${b.y}, ${b.x} ${b.y}`,
    ends: [
      { x: a.x + out * 8, y: a.y },
      { x: b.x + into * 8, y: b.y },
    ],
    middle: { x: (a.x + 3 * c + 3 * d + b.x) / 8, y: (a.y + b.y) / 2 },
  };
}
