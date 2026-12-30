// A number that readers move, to see what if: how it is written, and what somebody typed for it.
import type { MetricFormat } from '@canvas/design/metrics';
import { numberText } from './text.ts';

/** An input of the model. */
export interface Input {
  name: string;
  label: string;
  start: number;
  lowest: number;
  highest: number;
  step: number;
  format?: MetricFormat;
}

export type InputAs = 'slider' | 'number box';

/** A number that can be brought to a target. */
export interface Aim {
  id: string;
  name: string;
  format?: MetricFormat;
}

/** How many decimals a number is written with. 0.1 + 0.2 has one. */
const placesOf = (n: number): number => {
  const [, end = '', power = '0'] = /^-?\d+(?:\.(\d+))?(?:e(.+))?$/.exec(
    String(Number(n.toPrecision(12))),
  )!;
  return Math.max(0, end.length - Number(power));
};

/** As fine as its steps, and a little finer for one between two of them. */
export function inputText(value: number, { step, format }: Input, money?: string): string {
  const size = format?.kind === 'percent' ? 100 : 1;
  const own = placesOf(step * size);
  const places = Math.min(Math.max(own, placesOf(value * size)), own + 2);
  return numberText(value, format, { ...(money && { money }) }, places);
}

const SIZES: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 };

/** The number in what somebody typed: 5%, 1,200 or 1.2M. Null where there is none. */
export function typedNumber(text: string, format?: MetricFormat): number | null {
  const plain = text.replaceAll(/[\s,_]/g, '').replace('\u2212', '-');
  const [, sign, digits, letter = '', percent] =
    /^([-+]?)[^\d.\-+%]{0,3}(\d+\.?\d*|\.\d+)([kmb]?)(%?)$/i.exec(plain) ?? [];
  if (!digits) return null;
  const isPercent = percent || format?.kind === 'percent';
  const n = (Number(digits) * (SIZES[letter.toLowerCase()] ?? 1)) / (isPercent ? 100 : 1);
  return Number((sign === '-' ? -n : n).toPrecision(12));
}

/** The next step from here, within the ends. */
export const stepped = (value: number, by: number, { step, lowest, highest }: Input): number =>
  Number(Math.min(highest, Math.max(lowest, value + by * step)).toPrecision(12));
