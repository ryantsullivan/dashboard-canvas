// The settings of a table and a number, by the names that `docs/CHARTS.md` in canvas-design gives them. A widget has them
// under `chart`, each as one key with dots.
import type { Numbers } from './text.ts';

export type Settings = Record<string, unknown>;

/** Those of a widget, from its fields as the live document has them. */
export const settingsOf = (fields: Record<string, unknown>): Settings =>
  Object.fromEntries(
    Object.entries(fields)
      .filter(([key]) => key.startsWith('chart.'))
      .map(([key, value]) => [key.slice('chart.'.length), value]),
  );

const UNITS = ['ones', 'thousands', 'millions', 'billions'];

export function numbersOf(settings: Settings): Numbers {
  const { 'numbers.decimals': decimals, 'numbers.unit': unit } = settings;
  return {
    ...(Number.isInteger(decimals) &&
      (decimals as number) >= 0 &&
      (decimals as number) <= 10 && { decimals: decimals as number }),
    ...(UNITS.includes(unit as string) && { unit: unit as Numbers['unit'] }),
  };
}

export type InCells = 'number' | 'bar' | 'color';
const CAN: unknown[] = ['number', 'bar', 'color'];

/** How the cells of a column are drawn, and what was asked for where this version cannot do it. */
export function cellsOf(settings: Settings, names: string[]): { as: InCells; not?: string } {
  const asked = names.map((name) => settings[`cells.${name}`]).find((one) => one !== undefined);
  if (asked === undefined || CAN.includes(asked)) return { as: (asked as InCells) ?? 'number' };
  return { as: 'number', not: String(asked) };
}
