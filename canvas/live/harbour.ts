// The made-up shops as files of a project, for tests in which the engine reads the data itself.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MODEL, tables } from '../../widgets/demo/data';
import { PAGES, WIDGETS } from '../alone/shops';

/** `chart.cells.Margin` as the files have it, one within the other. */
export function nested(fields: Record<string, unknown>): Record<string, unknown> {
  const all: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(fields)) {
    const steps = name.split('.');
    const last = steps.pop()!;
    let at = all;
    for (const step of steps) at = (at[step] ??= {}) as Record<string, unknown>;
    at[last] = value;
  }
  return all;
}

/** Writes a dashboard with its model and its data. `lines` go into the model, and `widgets` onto the pages. */
export function writeShops(
  root: string,
  path: string,
  {
    lines = '',
    pages = {},
    widgets = {},
    first,
  }: {
    lines?: string;
    pages?: Record<string, Record<string, unknown>>;
    widgets?: Record<string, Record<string, unknown>>;
    /** The page that opens, in front of all others. */
    first?: string;
  } = {},
) {
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  for (const { name, columns } of tables()) {
    const all = columns as { name: string; values: unknown[] }[];
    const rows = all[0]!.values.map((_, row) => all.map(({ values }) => values[row]).join(','));
    const text = [all.map((column) => column.name).join(','), ...rows].join('\n');
    put(`data/${name.toLowerCase()}.csv`, `${text}\n`);
  }
  const levels = 'level Shops[Region] > Shops[Shop]\n';
  put('data/shops.model', `${MODEL.trim()}\n${levels}${lines}`);
  const parts = {
    dashboard: { format: 'dashboard.v0', title: 'Harbour shops', model: 'data/shops.model' },
    ...Object.fromEntries(
      Object.entries({ ...PAGES, ...pages }).map(([id, is]) => [
        `pages/${id}`,
        id === first ? { ...is, order: -1 } : is,
      ]),
    ),
    ...Object.fromEntries(
      Object.entries({ ...WIDGETS, ...widgets }).map(([id, is]) => [`widgets/${id}`, nested(is)]),
    ),
  };
  for (const [name, is] of Object.entries(parts))
    put(`${path}/${name}.json`, JSON.stringify(is, null, 2));
}
