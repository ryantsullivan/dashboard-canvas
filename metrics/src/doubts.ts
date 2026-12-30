// A column whose texts can mean two things is text until somebody says what it holds. The reader of the file says why,
// in words that speak of its settings, and here that becomes a question with its answers.
import type { MetricParts } from '@canvas/design/metrics';
import { upper } from './words.ts';

/** What a column holds, as a `column` line of the model says it. */
export interface Holds {
  is: 'number' | 'text' | 'date' | 'bool';
  /** What comes first in 03/04/2026. */
  first?: 'day' | 'month';
  /** A comma stands before the decimals. */
  comma?: boolean;
  /** Texts that stand for nothing. */
  empty?: string[];
}

export interface Answer {
  title: string;
  /** What that makes of one of its values. */
  so?: string;
  holds: Holds;
}

/** What the page keeps of a doubtful column. */
export interface Doubt {
  /** The reader's words. */
  says: string;
  /** Some of its texts, and all of its first ones without a digit. */
  texts: string[];
}

const SOME = 200;
const WORDS = 20;

/** The texts that the answers go by, out of all the values of a column. */
export function textsIn(values: Iterable<unknown>): string[] {
  const some = new Set<string>();
  const words = new Set<string>();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    if (some.size < SOME) some.add(value);
    if (words.size <= WORDS && !/\d/.test(value)) words.add(value);
  }
  return [...new Set([...some, ...words])];
}

const quoted = (texts: string[]) => texts.map((text) => `“${text}”`).join(', ');
const TWO_WAYS = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/;

/** 3 April 2026 for 03/04/2026, or nothing where that is no day. */
function dayIn(text: string, first: 'day' | 'month'): string | undefined {
  const found = TWO_WAYS.exec(text);
  if (!found) return undefined;
  const [a, b] = [Number(found[1]), Number(found[2])];
  const [day, month] = first === 'day' ? [a, b] : [b, a];
  const date = new Date(Date.UTC(2024, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  const name = date.toLocaleString('en', { month: 'long', timeZone: 'UTC' });
  return `“${text}” is ${day} ${name}`;
}

const TEXT: Answer = { title: 'Text', holds: { is: 'text' } };
const NUMBERS: Answer = { title: 'Numbers', holds: { is: 'number' } };

/** Dates, once for each order that all of them can have. */
function datesFrom(texts: string[]): Answer[] {
  const open = texts.filter((text) => TWO_WAYS.test(text));
  const [example] = open;
  if (!example) return [{ title: 'Dates', holds: { is: 'date' } }];
  const orders = (['day', 'month'] as const).flatMap((first): Answer[] => {
    const so = dayIn(example, first);
    return so && open.every((text) => dayIn(text, first))
      ? [{ title: `Dates, ${first} first`, so, holds: { is: 'date', first } }]
      : [];
  });
  return orders.length ? orders : [{ title: 'Dates', holds: { is: 'date' } }];
}

/** `1,250` as a number, with its comma or its point between thousands or before a fraction. */
function numbersFrom(example: string): Answer[] {
  const plain = (text: string) => String(Number(text.replace(/[^\d.-]/g, '')));
  const asThousands = plain(example.replace(/[.,]/g, ''));
  const asFraction = plain(example.replace(',', '.'));
  const hasComma = example.includes(',');
  const of = (value: string, comma: boolean): Answer => ({
    title: `“${example}” is ${value}`,
    holds: { is: 'number', ...(comma && { comma }) },
  });
  return [of(asThousands, !hasComma), of(asFraction, hasComma)];
}

/** Why it is asked, and what can be answered. */
export function askedOf({ says, texts }: Doubt): { why: string; answers: Answer[] } {
  // What stands after it is about settings that only the reader has.
  const [first = ''] = says.split(/; (?:set|choose|list) /);
  const why = `${upper(first.replace(/`([^`]*)`/g, '“$1”')).replace(/\.$/, '')}.`;
  const example = /such as `([^`]+)`/.exec(says)?.[1];
  if (says.includes('a cell cannot hold')) return { why, answers: [TEXT] };
  if (says.includes('day first or month first'))
    return { why, answers: [...datesFrom(example ? [example, ...texts] : texts), TEXT] };
  if (example && says.includes('can stand between thousands'))
    return { why, answers: [...numbersFrom(example), TEXT] };
  if (says.includes('seem to have a decimal comma'))
    return { why, answers: [...(example ? numbersFrom(example).slice(1) : []), TEXT] };
  if (/look like codes|too long/.test(says)) return { why, answers: [TEXT, NUMBERS] };
  if (/^(most of it is|it mixes|it has) /.test(says) && !/percentages|amounts in/.test(says)) {
    // Only what has no digit is surely no number and no date. The rest shows as an error, and is not passed over.
    const empty = texts.filter((text) => !/\d/.test(text));
    const isShort = empty.length > 0 && empty.length <= WORDS;
    const answers = [
      ...(/\bdates\b/.test(says) ? datesFrom(texts) : []),
      ...(/\bnumbers\b/.test(says) ? [NUMBERS] : []),
    ].map((one): Answer => {
      if (!isShort) return one;
      const shown = quoted(empty.slice(0, 3)) + (empty.length > 3 ? ' and others' : '');
      const blank = `${shown} ${empty.length > 1 ? 'are' : 'is'} blank`;
      return {
        ...one,
        so: one.so ? `${one.so}, ${blank}` : blank,
        holds: { ...one.holds, empty },
      };
    });
    return { why, answers: [...answers, TEXT] };
  }
  return { why, answers: [NUMBERS, TEXT] };
}

/** The line of the model that settles it. */
export const columnLine = (field: string, holds: Holds): MetricParts =>
  ({ column: { field, ...holds } }) as MetricParts;

/** `date, day first`, for a column that somebody answered. */
export function holdsText({ is, first, comma, empty }: Holds): string {
  const name = { number: 'Numbers', text: 'Text', date: 'Dates', bool: 'Yes or no' }[is];
  return [
    name,
    ...(first ? [`${first} first`] : []),
    ...(comma ? ['decimal comma'] : []),
    ...(empty?.length ? [`${quoted(empty)} ${empty.length > 1 ? 'are' : 'is'} blank`] : []),
  ].join(', ');
}
