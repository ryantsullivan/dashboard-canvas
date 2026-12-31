// The hierarchies of a model: fields from broad to fine, such as Region and then Shop. A click on a page goes down
// them. The model file has one line for each, and these are the rules for it.
import type { ModelView } from '@canvas/design/model';
import { splitField } from './formula.ts';
import { partsIn, type LinkIn } from './links.ts';

const alike = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export interface LevelsIn {
  /** What an edit calls its line. */
  key: string;
  /** From broad to fine. */
  fields: string[];
  label?: string;
}

export const levelsIn = (view: ModelView): LevelsIn[] =>
  partsIn<Omit<LevelsIn, 'key'>>(view, 'level').map(({ key, parts }) => ({ key, ...parts }));

const named = (field: string) => splitField(field).field;

/** Its own name, or those of its levels. */
export const levelsName = ({ fields, label }: Omit<LevelsIn, 'key'>): string =>
  label || fields.map(named).join(', ');

export const levelsKeyOf = (fields: string[]): string => `level ${fields[0]!.toLowerCase()}`;
/** The panel of one with a single level so far, which the file cannot hold yet. */
export const beginKeyOf = (field: string): string => `begins ${field}`;
export const beginInKey = (key: string): string | null =>
  key.startsWith('begins ') ? key.slice('begins '.length) : null;

/** A column that means the same as one of another table is that one, as in what widgets say. */
export function settled(field: string, links: Pick<LinkIn, 'from' | 'to' | 'both'>[]): string {
  const seen = new Set<string>();
  let now = field;
  while (!seen.has(now.toLowerCase())) {
    seen.add(now.toLowerCase());
    const next = links.find(({ from, both }) => !both && from.length === 1 && alike(from[0]!, now));
    if (!next) break;
    now = next.to[0]!;
  }
  return now;
}

/** Why these cannot be a hierarchy beside the others, or null. A click on a field can open only one thing. */
export function levelsProblem(fields: string[], others: LevelsIn[]): string | null {
  const keys = fields.map((field) => field.toLowerCase());
  const twice = fields.find((_, at) => keys.indexOf(keys[at]!) !== at);
  if (twice) return `${named(twice)} is in it already.`;
  const same = others.find((one) => alike(one.fields[0]!, fields[0]!));
  if (same) return `${levelsName(same)} begins with ${named(fields[0]!)} already.`;
  const opens = new Map<string, { into: string; by: string }>();
  for (const by of others)
    by.fields
      .slice(1)
      .forEach((into, at) => opens.set(by.fields[at]!.toLowerCase(), { into, by: levelsName(by) }));
  for (const [at, field] of fields.entries()) {
    const [next, own] = [fields[at + 1], opens.get(keys[at]!)];
    if (next && own && !alike(own.into, next))
      return `${named(field)} opens ${named(own.into)} already, in ${own.by}.`;
  }
  // Two that are fine alone can lead around in a circle together.
  fields.slice(1).forEach((into, at) => opens.set(keys[at]!, { into, by: '' }));
  for (const field of fields) {
    const seen = new Set<string>();
    for (let now: string | undefined = field.toLowerCase(); now;) {
      if (seen.has(now)) return `${named(field)} would open into itself.`;
      seen.add(now);
      now = opens.get(now)?.into.toLowerCase();
    }
  }
  return null;
}

/** Where a new level goes by itself: above the first one that has more values. */
export function withLevel(
  fields: string[],
  field: string,
  count: (field: string) => number | null,
): string[] {
  const own = count(field);
  const at = fields.findIndex((one) => own !== null && (count(one) ?? 0) > own);
  return at < 0 ? [...fields, field] : [...fields.slice(0, at), field, ...fields.slice(at)];
}

/** The same levels with one of them in another place. `to` counts the places between them, with the one that moves. */
export function moved(fields: string[], from: number, to: number): string[] {
  const rest = fields.filter((_, at) => at !== from);
  rest.splice(to > from ? to - 1 : to, 0, fields[from]!);
  return rest;
}
