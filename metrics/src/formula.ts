// A formula as its parts, the way `PageMetrics.read` gives them and `write` takes them, and as what a person sees:
// something to begin with, and one step after another that changes all of what stands above it. Both hold the same
// parts, so nothing is lost on the way there and back.

export type Unit = 'day' | 'week' | 'month' | 'quarter' | 'year';
export type What =
  | 'sum'
  | 'average'
  | 'min'
  | 'max'
  | 'median'
  | 'count'
  | 'countunique'
  | 'percentile'
  | 'stdev'
  | 'last'
  | 'first';
export type Sum = '+' | '-' | '*' | '/';
export type Compares = '=' | '<>' | '<' | '<=' | '>' | '>=';
export type Op = Sum | Compares | 'and' | 'or';
export type Earlier = 'previous' | { ago: { n: number; unit: Unit } };
export type Window =
  'all_to_date' | { last: { n: number; unit: Unit } } | { to_date: { unit: Unit } };
export type Scope = { field: string } | { table: string };
export type Whole = 'total' | { all: Scope[] };

export type Literal =
  { number: string } | { text: string } | { bool: boolean } | { date: string } | { month: string };

export interface Aggregate {
  what: What;
  of: Expr;
  part?: string;
  /** For `last` and `first`, what has a day of its own. For the others, what `of` is worked out for first. */
  by?: string[];
  where?: Expr;
}

export type Expr =
  | Literal
  | { field: string }
  | { name: string }
  | { aggregate: Aggregate }
  | { minus: Expr }
  | { not: Expr }
  | { two: [Op, Expr, Expr] }
  | { in: [Expr, Literal[]] }
  | { between: [Expr, Expr, Expr] }
  | { is_blank: Expr }
  | { contains: [Expr, Expr] }
  | { starts_with: [Expr, Expr] }
  | { call: ['if' | 'round' | 'abs' | 'ifblank' | 'hour' | 'seconds' | 'day', Expr[]] }
  | { at: [Expr, Earlier] }
  | { over: [Expr, Window] }
  | { up_to: [Expr, string] }
  | { reaching: [Expr, string] }
  | { open_until: [Expr, string] }
  | { of: [Expr, Whole] }
  | { share_of: [Expr, Whole] }
  | { where: [Expr, Expr] }
  /** Still to be chosen. Only the menus know it: a formula with one is not written. */
  | { hole: true };

export interface Format {
  kind: 'number' | 'currency' | 'percent';
  places?: number;
}

export interface Metric {
  name: string;
  is: Expr;
  label?: string;
  format?: Format;
  good?: 'up' | 'down';
  note?: string;
}

/** Whether it takes together what a metric gives for each customer, and not the rows. */
export const isPerEach = ({ what, by }: Aggregate): boolean =>
  !!by?.length && what !== 'last' && what !== 'first';
/** The average of a formula over the values of a field: `AVERAGE(revenue BY Orders[Customer])`. */
export const averagePer = (of: Expr, field: string): Expr => ({
  aggregate: { what: 'average', of, by: [field] },
});

export const HOLE: Expr = { hole: true };
export const num = (n: number | string): Literal => ({ number: String(n) });

export const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const [x, y] = [a, b] as Record<string, unknown>[];
  const keys = Object.keys(x!).filter((k) => x![k] !== undefined);
  return (
    keys.length === Object.keys(y!).filter((k) => y![k] !== undefined).length &&
    keys.every((k) => same(x![k], y![k]))
  );
};

/** The parts inside one part, for a walk through all of them. */
function inside(x: Expr): Expr[] {
  if ('aggregate' in x) {
    const { of, where } = x.aggregate;
    return where ? [of, where] : [of];
  }
  if ('minus' in x) return [x.minus];
  if ('not' in x) return [x.not];
  if ('is_blank' in x) return [x.is_blank];
  if ('two' in x) return [x.two[1], x.two[2]];
  if ('in' in x) return [x.in[0], ...x.in[1]];
  if ('between' in x) return x.between;
  if ('contains' in x) return x.contains;
  if ('starts_with' in x) return x.starts_with;
  if ('call' in x) return x.call[1];
  if ('at' in x) return [x.at[0]];
  if ('over' in x) return [x.over[0]];
  if ('up_to' in x) return [x.up_to[0]];
  if ('reaching' in x) return [x.reaching[0]];
  if ('open_until' in x) return [x.open_until[0]];
  if ('of' in x) return [x.of[0]];
  if ('share_of' in x) return [x.share_of[0]];
  if ('where' in x) return x.where;
  return [];
}

/** Whether nothing in it is still to be chosen. A number without digits is one to choose too. */
export const isWhole = (x: Expr): boolean =>
  !('hole' in x || ('number' in x && x.number === '')) && inside(x).every(isWhole);

export const isLiteral = (x: Expr): x is Literal =>
  'number' in x || 'text' in x || 'bool' in x || 'date' in x || 'month' in x;

const isSum = (op: Op): op is Sum => op === '+' || op === '-' || op === '*' || op === '/';

/** One change to what stands above it. */
export type Step =
  | { do: 'sum'; op: Sum; by: Expr }
  | { do: 'where'; is: Expr }
  | { do: 'at'; when: Earlier }
  | { do: 'over'; window: Window }
  | { do: 'up_to'; table: string }
  | { do: 'reaching' | 'open_until'; field: string }
  | { do: 'of'; whole: Whole }
  | { do: 'share_of'; whole: Whole }
  /** How much it grew since an earlier time. `1` is written `x / earlier - 1`, `0` as `(x - earlier) / earlier`. */
  | { do: 'growth'; when: Earlier; less: 0 | 1 }
  | { do: 'difference'; when: Earlier }
  | { do: 'round'; places?: Expr }
  | { do: 'abs' }
  | { do: 'minus' }
  | { do: 'ifblank'; other: Expr }
  /** The hour or the day of a time. */
  | { do: 'hour' | 'day' }
  /** Since midnight, or until another time. */
  | { do: 'seconds'; to?: Expr };

export interface Steps {
  base: Expr;
  steps: Step[];
}

/** `x` when this is `x AT earlier`, for the same `x`. */
const earlierOf = (x: Expr, of: Expr): Earlier | null =>
  'at' in x && same(x.at[0], of) ? x.at[1] : null;

/** The last step of a formula and what it changes, or null for something to begin with. */
function lastStep(x: Expr): [Expr, Step] | null {
  if ('two' in x) {
    const [op, a, b] = x.two;
    if (!isSum(op)) return null;
    if (op === '-' && same(b, num(1)) && 'two' in a && a.two[0] === '/') {
      const when = earlierOf(a.two[2], a.two[1]);
      if (when) return [a.two[1], { do: 'growth', when, less: 1 }];
    }
    if (op === '/' && 'two' in a && a.two[0] === '-' && same(a.two[2], b)) {
      const when = earlierOf(b, a.two[1]);
      if (when) return [a.two[1], { do: 'growth', when, less: 0 }];
    }
    const when = op === '-' && earlierOf(b, a);
    if (when) return [a, { do: 'difference', when }];
    return [a, { do: 'sum', op, by: b }];
  }
  if ('where' in x) return [x.where[0], { do: 'where', is: x.where[1] }];
  if ('at' in x) return [x.at[0], { do: 'at', when: x.at[1] }];
  if ('over' in x) return [x.over[0], { do: 'over', window: x.over[1] }];
  if ('up_to' in x) return [x.up_to[0], { do: 'up_to', table: x.up_to[1] }];
  if ('reaching' in x) return [x.reaching[0], { do: 'reaching', field: x.reaching[1] }];
  if ('open_until' in x) return [x.open_until[0], { do: 'open_until', field: x.open_until[1] }];
  if ('of' in x) return [x.of[0], { do: 'of', whole: x.of[1] }];
  if ('share_of' in x) return [x.share_of[0], { do: 'share_of', whole: x.share_of[1] }];
  if ('minus' in x) return [x.minus, { do: 'minus' }];
  if ('call' in x) {
    const [what, [first, second]] = x.call;
    if (what === 'abs') return [first!, { do: 'abs' }];
    if (what === 'round')
      return [first!, second ? { do: 'round', places: second } : { do: 'round' }];
    if (what === 'ifblank') return [first!, { do: 'ifblank', other: second! }];
    if (what === 'hour' || what === 'day') return [first!, { do: what }];
    if (what === 'seconds')
      return [first!, second ? { do: 'seconds', to: second } : { do: 'seconds' }];
  }
  return null;
}

export function stepsOf(x: Expr): Steps {
  const steps: Step[] = [];
  let base = x;
  for (let last = lastStep(base); last; last = lastStep(base)) {
    base = last[0];
    steps.unshift(last[1]);
  }
  return { base, steps };
}

export function after(x: Expr, step: Step): Expr {
  switch (step.do) {
    case 'sum':
      return { two: [step.op, x, step.by] };
    case 'where':
      return { where: [x, step.is] };
    case 'at':
      return { at: [x, step.when] };
    case 'over':
      return { over: [x, step.window] };
    case 'up_to':
      return { up_to: [x, step.table] };
    case 'reaching':
      return { reaching: [x, step.field] };
    case 'open_until':
      return { open_until: [x, step.field] };
    case 'of':
      return { of: [x, step.whole] };
    case 'share_of':
      return { share_of: [x, step.whole] };
    case 'difference':
      return { two: ['-', x, { at: [x, step.when] }] };
    case 'growth': {
      const was: Expr = { at: [x, step.when] };
      return step.less
        ? { two: ['-', { two: ['/', x, was] }, num(1)] }
        : { two: ['/', { two: ['-', x, was] }, was] };
    }
    case 'round':
      return { call: ['round', step.places ? [x, step.places] : [x]] };
    case 'abs':
      return { call: ['abs', [x]] };
    case 'minus':
      return { minus: x };
    case 'ifblank':
      return { call: ['ifblank', [x, step.other]] };
    case 'hour':
    case 'day':
      return { call: [step.do, [x]] };
    case 'seconds':
      return { call: ['seconds', step.to ? [x, step.to] : [x]] };
  }
}

export const formulaOf = ({ base, steps }: Steps): Expr => steps.reduce(after, base);

/** Conditions that belong together. */
export type Join = 'all' | 'any' | 'none' | 'not all';

export interface Together {
  join: Join;
  items: Expr[];
}

function chain(x: Expr, op: 'and' | 'or'): Expr[] {
  // Only to the left, as the language reads them. What stands in brackets on the right stays a group of its own.
  return 'two' in x && x.two[0] === op ? [...chain(x.two[1], op), x.two[2]] : [x];
}

/** The conditions of a group, or null for a single one. */
export function togetherOf(x: Expr): Together | null {
  if ('two' in x && x.two[0] === 'and') return { join: 'all', items: chain(x, 'and') };
  if ('two' in x && x.two[0] === 'or') return { join: 'any', items: chain(x, 'or') };
  if ('not' in x) {
    const within = togetherOf(x.not);
    if (within?.join === 'all') return { join: 'not all', items: within.items };
    if (within?.join === 'any') return { join: 'none', items: within.items };
  }
  return null;
}

/** The condition that says so. With one item it is that item, and with none nothing. */
export function conditionOf({ join, items }: Together): Expr | null {
  const [first, ...rest] = items;
  if (!first) return null;
  const isNot = join === 'none' || join === 'not all';
  if (!rest.length) return isNot ? { not: first } : first;
  const op = join === 'all' || join === 'not all' ? 'and' : 'or';
  const all = rest.reduce<Expr>((a, b) => ({ two: [op, a, b] }), first);
  return isNot ? { not: all } : all;
}

/** How a single condition compares. `is` takes one value or several, and `yes` none. */
export type How =
  'is' | '<' | '<=' | '>' | '>=' | 'between' | 'contains' | 'starts' | 'blank' | 'yes';

export interface Condition {
  left: Expr;
  how: How;
  not: boolean;
  right: Expr[];
}

export function partsOf(x: Expr): Condition {
  if ('not' in x) {
    const within = partsOf(x.not);
    return { ...within, not: !within.not };
  }
  if ('two' in x) {
    const [op, left, right] = x.two;
    if (op === '=' || op === '<>') return { left, how: 'is', not: op === '<>', right: [right] };
    if (op === '<' || op === '<=' || op === '>' || op === '>=')
      return { left, how: op, not: false, right: [right] };
  }
  if ('in' in x) return { left: x.in[0], how: 'is', not: false, right: x.in[1] };
  if ('between' in x)
    return { left: x.between[0], how: 'between', not: false, right: x.between.slice(1) };
  if ('contains' in x)
    return { left: x.contains[0], how: 'contains', not: false, right: [x.contains[1]] };
  if ('starts_with' in x)
    return { left: x.starts_with[0], how: 'starts', not: false, right: [x.starts_with[1]] };
  if ('is_blank' in x) return { left: x.is_blank, how: 'blank', not: false, right: [] };
  return { left: x, how: 'yes', not: false, right: [] };
}

export function comparing({ left, how, not, right }: Condition): Expr {
  const [a = HOLE, b = HOLE] = right;
  const turned = (x: Expr): Expr => (not ? { not: x } : x);
  switch (how) {
    case 'is':
      return right.length > 1
        ? turned({ in: [left, right as Literal[]] })
        : { two: [not ? '<>' : '=', left, a] };
    case 'between':
      return turned({ between: [left, a, b] });
    case 'contains':
      return turned({ contains: [left, a] });
    case 'starts':
      return turned({ starts_with: [left, a] });
    case 'blank':
      return turned({ is_blank: left });
    case 'yes':
      return turned(left);
    default:
      return turned({ two: [how, left, a] });
  }
}

/** Whether it is a condition, so that it is shown as one. */
export const isCondition = (x: Expr): boolean =>
  'not' in x ||
  'in' in x ||
  'between' in x ||
  'is_blank' in x ||
  'contains' in x ||
  'starts_with' in x ||
  ('two' in x && !isSum(x.two[0]));

/** `'Our shops'[Region]` as its table and its field. */
export function splitField(field: string): { table: string; field: string } {
  const found = /^('(?:[^']|'')*'|[^[]*)\[([\s\S]*)\]$/.exec(field);
  if (!found) return { table: '', field };
  const [, table = '', name = ''] = found;
  return {
    table: table.startsWith("'") ? table.slice(1, -1).replace(/''/g, "'") : table,
    field: name.replace(/\]\]/g, ']'),
  };
}

const isPlain = (name: string) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name);

export const joinField = (table: string, field: string): string =>
  `${isPlain(table) ? table : `'${table.replace(/'/g, "''")}'`}[${field.replace(/\]/g, ']]')}]`;

/** Whether a field stands anywhere in a formula. */
export function mentions(x: unknown, field: string): boolean {
  if (typeof x === 'string') return x.toLowerCase() === field.toLowerCase();
  return typeof x === 'object' && !!x && Object.values(x).some((one) => mentions(one, field));
}

/** The metrics that a formula names, each once. */
export function metricNames(x: Expr): string[] {
  const names = new Map<string, string>();
  const walk = (one: unknown): void => {
    if (Array.isArray(one)) return one.forEach(walk);
    if (typeof one !== 'object' || !one) return;
    // The rows of a table are counted by its name, which is no metric.
    if ('aggregate' in one) {
      const own = (one as { aggregate: Aggregate }).aggregate;
      const { of, where } = own;
      if (!('name' in of) || isPerEach(own)) walk(of);
      return walk(where);
    }
    if ('name' in one && typeof one.name === 'string')
      return void names.set(one.name.toLowerCase(), one.name);
    Object.values(one).forEach(walk);
  };
  walk(x);
  return [...names.values()];
}
