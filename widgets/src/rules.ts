// The color rules of a table, `shade.rules` of the shared chart settings, a line each: `Margin below 0.2 danger`, or
// `Revenue below Target danger`. `crates/dashboard-canvas/src/rules.rs` reads and writes the same lines.
import type { Settings } from './settings.ts';

export interface ColorRule {
  /** The column whose cells get the color. Without one, all numbers do. */
  column?: string;
  how: 'below' | 'above';
  /** A number, or the name of another column in the same row. */
  limit: number | string;
  /** By its name in the kit, or as `#rrggbb`. */
  color: string;
}

const KIT = ['danger', 'warning', 'success', 'accent'];
const isColor = (word: string) => KIT.includes(word) || /^#[0-9a-f]{6}$/i.test(word);
/** A color as CSS has it. */
export const cssColor = (color: string): string =>
  color.startsWith('#') ? color : `var(--color-${color})`;

const NUMBER = /^-?\d+(\.\d+)?%?$/;
const isHow = (word: string): word is ColorRule['how'] => word === 'below' || word === 'above';

/** Undefined for a line that says something else. */
export function readRule(line: string): ColorRule | undefined {
  const words = [...line.matchAll(/"((?:[^"\\]|\\.)*)"|([^\s"]+)|"/g)].map(([, quoted, bare]) =>
    quoted === undefined ? { text: bare, isBare: true } : { text: quoted.replace(/\\(.)/g, '$1') },
  );
  // A quote that is not closed.
  if (words.some(({ text }) => text === undefined)) return undefined;
  const at = words.findIndex(({ text, isBare }) => isBare && isHow(text!));
  const last = words.at(-1);
  if (at < 0 || !last?.isBare || !isColor(last.text!)) return undefined;
  const join = (some: typeof words) => some.map(({ text }) => text).join(' ');
  const limit = words.slice(at + 1, -1);
  if (!limit.length) return undefined;
  const text = join(limit);
  const isNumber = limit.length === 1 && limit[0]!.isBare && NUMBER.test(text);
  return {
    ...(at > 0 && { column: join(words.slice(0, at)) }),
    how: words[at]!.text as ColorRule['how'],
    limit: !isNumber ? text : text.endsWith('%') ? +text.slice(0, -1) / 100 : +text,
    color: last.text!,
  };
}

/** How many days a number is without, of those that its limit is about. */
export interface Lacks {
  days: number;
  of: number;
}

/**
 * Whether a number is beyond its limit whatever the missing days bring. They count for twice as much as the others here, so
 * two days before the end of June a shop at 82% of its target is behind, and one at 99% can still make it. Nothing can be
 * said below zero, such as of a difference: a small one can turn within a day.
 */
export function holdsAnyway(
  value: number,
  limit: number,
  isBelow: boolean,
  { days, of }: Lacks,
): boolean {
  if (value < 0 || limit <= 0 || days >= of) return false;
  const most = 1 + (2 * days) / (of - days);
  return isBelow ? value * most < limit : value / most > limit;
}

const named = (name: string) =>
  /^[\p{L}_][\p{L}\p{N}_./-]*$/u.test(name) && !isHow(name)
    ? name
    : `"${name.replace(/[\\"]/g, '\\$&')}"`;
/** All digits, since a rule has no short form for a very small or a very large number. */
const digits = (n: number) =>
  /e/.test(String(n)) ? n.toFixed(12).replace(/\.?0+$/, '') : String(n);

export const writeRule = ({ column, how, limit, color }: ColorRule): string =>
  [
    ...(column === undefined ? [] : [named(column)]),
    ...[how, typeof limit === 'number' ? digits(limit) : named(limit), color],
  ].join(' ');

/** The lines of a widget that count, in their order. */
export function rulesOf(settings: Settings): string[] {
  const { 'shade.by': by, 'shade.rules': rules } = settings;
  if (by !== undefined && by !== 'rules') return [];
  return Array.isArray(rules) ? rules.map(String) : [];
}
