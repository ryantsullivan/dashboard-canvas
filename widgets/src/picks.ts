// What a press on a filter or on a header picks next.
import type { MetricValue } from '@canvas/design/metrics';
import { keyOf, nameText } from './text.ts';

export type Order = { by: string; down?: boolean };

/** From the largest number down, or from the first name up. Then the other way, and then as it was. */
export function nextOrder(by: string, isNumber: boolean, now?: Order | null): Order | null {
  if (now?.by !== by) return { by, down: isNumber };
  return !!now.down === isNumber ? { by, down: !isNumber } : null;
}

/** What is picked, in a few words. */
export function pickedText(picked: MetricValue[]): string {
  if (!picked.length) return 'All';
  return picked.length > 2
    ? `${picked.length} picked`
    : picked.map((one) => nameText(one)).join(', ');
}

export function toggled(picked: MetricValue[], value: MetricValue): MetricValue[] {
  const key = keyOf(value);
  const others = picked.filter((one) => keyOf(one) !== key);
  return others.length < picked.length ? others : [...picked, value];
}
