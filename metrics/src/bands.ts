// Groups of an amount, such as “Up to 7”, “Over 7 to 30” and “Over 30”. The language has them as one IF in another.
import { num, same, type Expr } from './formula.ts';

export interface Band {
  to: string;
  /** Without one, it is called by its limits. */
  name?: string;
}

export interface Bands {
  of: Expr;
  op: '<=' | '<';
  /** From low to high. */
  groups: Band[];
  /** What the rest is called. */
  rest?: string;
}

/** What a group is called by itself. After the last one stands the rest. */
export function bandName({ op, groups }: Bands, at: number): string {
  const [from, to] = [groups[at - 1]?.to, groups[at]?.to];
  if (op === '<=')
    return to === undefined
      ? `Over ${from}`
      : from === undefined
        ? `Up to ${to}`
        : `Over ${from} to ${to}`;
  return to === undefined
    ? `${from} and over`
    : from === undefined
      ? `Under ${to}`
      : `${from} to under ${to}`;
}

/** The groups that a formula makes, or null for any other formula. */
export function bandsOf(x: Expr): Bands | null {
  const names: string[] = [];
  const groups: Band[] = [];
  let first: { of: Expr; op: '<=' | '<' } | null = null;
  let rest: Expr | undefined = x;
  while (rest && 'call' in rest) {
    const [what, [is, then, other]]: ['if' | string, Expr[]] = rest.call;
    if (what !== 'if' || !is || !then || !('two' in is) || !('text' in then)) return null;
    const [op, of, to] = is.two;
    if ((op !== '<=' && op !== '<') || !('number' in to)) return null;
    if (first && (first.op !== op || !same(first.of, of))) return null;
    if (groups.length && +groups.at(-1)!.to >= +to.number) return null;
    first ??= { of, op };
    groups.push({ to: to.number });
    names.push(then.text);
    rest = other;
  }
  if (!first || !rest || !('text' in rest)) return null;
  const all: Bands = { ...first, groups };
  const own = (name: string, at: number) => (name === bandName(all, at) ? {} : { name });
  const last = own(rest.text, groups.length).name;
  return {
    ...first,
    groups: groups.map((one, at) => ({ ...one, ...own(names[at]!, at) })),
    ...(last !== undefined && { rest: last }),
  };
}

export function formulaOfBands(bands: Bands): Expr {
  const groups = bands.groups.toSorted((a, b) => +a.to - +b.to);
  const all = { ...bands, groups };
  return groups.reduceRight<Expr>(
    (other, { to, name }, at) => ({
      call: [
        'if',
        [{ two: [bands.op, bands.of, num(to)] }, { text: name ?? bandName(all, at) }, other],
      ],
    }),
    { text: bands.rest ?? bandName(all, groups.length) },
  );
}

/** A round number about halfway. */
export function halfway(low: number, high: number): string {
  const wide = high - low;
  if (!(wide > 0)) return String(low + 1);
  const round = 10 ** Math.floor(Math.log10(wide / 2));
  const at = [round, round / 2, round / 10, round / 100]
    .map((one) => Math.round((low + high) / 2 / one) * one)
    .find((one) => one > low && one < high);
  return String(Number((at ?? (low + high) / 2).toPrecision(12)));
}

/** One more group above the others. */
export function another(bands: Bands, high?: number): Bands {
  const last = +(bands.groups.at(-1)?.to ?? 0);
  const before = +(bands.groups.at(-2)?.to ?? 0);
  const to =
    high !== undefined && high > last ? halfway(last, high) : String(last + (last - before || 1));
  return { ...bands, groups: [...bands.groups, { to }] };
}
