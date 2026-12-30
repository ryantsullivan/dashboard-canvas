// Changing a chart by its parts: what a click on an axis or a right-click on a bar opens, the button on the toolbar, and
// the settings that the command menu finds. What they look like is shared (`ChartPopover` in canvas-design). This says
// which charts they are about and writes what is chosen into the widgets.
import { createContext, useMemo, useState, type ReactNode } from 'react';
import type { Command, MenuEntry } from '@canvas/design';
import {
  ChartPopover,
  compareWith,
  heading,
  partAt,
  pointActions,
  searchFor,
  type Changes,
  type ChartSetting,
  type Pointed,
  type SetChart,
} from '@canvas/design/charts';
import { SlidersHorizontal } from '@canvas/design/icons';
import { settingsOf } from '@dashboard-canvas/widgets';
import type { Numbers } from './numbers';
import { newRun } from './useWriting';
import type { PageWidgets, Shown } from './widgets';

/** The sentence says these already, and a widget has a title of its own. */
const LEAVE = [
  ...['stack', 'sort', 'category.only', 'title'],
  ...['running', 'bars.draw', 'bars.mirror'],
];

/** Whether the parts of a widget's chart can be clicked now, and such a click. */
export const PartsContext = createContext<{
  has: (id: string) => boolean;
  on: (id: string, pointed: Pointed) => void;
} | null>(null);

const elementOf = (id: string) =>
  document.querySelector<HTMLElement>(`.db-board [data-widget="${CSS.escape(id)}"]`);

/** The chart as a whole, where nothing in it was clicked. */
function wholeOf(id: string): Pointed {
  const box = elementOf(id)?.getBoundingClientRect() ?? new DOMRect();
  return { part: 'chart', at: { x: box.x, y: box.y, width: box.width, height: box.height } };
}

interface Opened {
  ids: string[];
  pointed: Pointed;
  only?: ChartSetting;
}

export function useChartParts({
  widgets,
  numbers,
  chosen,
  isOn,
  onSearch,
}: {
  widgets: PageWidgets;
  numbers: Numbers;
  /** The widgets that are selected. */
  chosen: Shown[];
  /** Whether the page can be changed here now. */
  isOn: () => boolean;
  /** Opens the command menu. */
  onSearch: () => void;
}) {
  const [opened, setOpened] = useState<Opened | null>(null);
  /** What the last right-click was on, for the menu that it opens. */
  const [pressed, setPressed] = useState<{ id: string; pointed: Pointed } | null>(null);
  const charts = numbers.getCharts();

  const setOf = (widget: Shown): SetChart | null => {
    const drawn = numbers.get(widget.id);
    if (drawn.is !== 'chart' || !drawn.charted) return null;
    const own = Object.fromEntries(
      Object.entries(settingsOf(widget.fields)).filter(([, value]) => value !== ''),
    );
    return { asked: drawn.charted.asked, own };
  };
  const all = chosen.flatMap((widget) => {
    const set = setOf(widget);
    return set ? [{ widget, set }] : [];
  });
  // With a table among them, the button would change only some of what is selected.
  const areCharts = all.length > 0 && all.length === chosen.length;
  const one = all.length === 1 && areCharts ? all[0]! : undefined;

  /** The scale that a chart shares with others, by its name. */
  const scaleOf = ({ fields }: Shown): string | undefined => {
    const same = settingsOf(fields)['value.same'];
    return typeof same === 'string' && same ? same : undefined;
  };
  const write = (ids: string[], changes: Changes[]) => {
    const run = newRun();
    const every = new Map(ids.map((id, i) => [id, { ...changes[i] }]));
    // The ends of a scale are those of every chart that has it.
    for (const [id, own] of [...every]) {
      const ends = Object.entries(own).filter(([key]) => /^value\.(min|max)$/.test(key));
      const from = widgets.widgets().find((one) => one.id === id);
      const same = from && scaleOf(from);
      if (!ends.length || !same) continue;
      for (const one of widgets.widgets())
        if (scaleOf(one) === same)
          every.set(one.id, { ...Object.fromEntries(ends), ...every.get(one.id) });
    }
    for (const [id, own] of every) {
      const fields = Object.entries(own).map(([key, value]) => [`chart.${key}`, value]);
      widgets.edit('Chart', id, Object.fromEntries(fields), undefined, run);
    }
    widgets.endRun();
  };
  const open = (ids: string[], pointed: Pointed, only?: ChartSetting) =>
    setOpened({ ids, pointed, ...(only && { only }) });

  const context = useMemo(
    () => ({
      has: (id: string) =>
        isOn() &&
        elementOf(id)?.dataset.selected !== undefined &&
        document.querySelectorAll('.db-board [data-widget][data-selected]').length === 1,
      on: (id: string, pointed: Pointed) => open([id], pointed),
    }),
    [isOn],
  );

  // It goes with its chart: deleted, on a page that was left, or no longer selected.
  const isThere =
    !!opened &&
    opened.ids.length === all.length &&
    opened.ids.every((id) => all.some(({ widget }) => widget.id === id));
  if (opened && !isThere) setOpened(null);

  let popover: ReactNode = null;
  if (opened && isThere && charts)
    popover = (
      <ChartPopover
        // What is typed in one belongs to that part.
        key={JSON.stringify([opened.ids, opened.pointed, opened.only?.key])}
        charts={charts}
        all={opened.ids.map((id) => all.find(({ widget }) => widget.id === id)!.set)}
        pointed={opened.pointed}
        {...(opened.only && { only: opened.only })}
        leave={LEAVE}
        scales={widgets.widgets().flatMap((one) => scaleOf(one) ?? [])}
        onChange={(changes) => write(opened.ids, changes)}
        onSearch={onSearch}
        onClose={() => {
          setOpened(null);
          elementOf(opened.ids[0]!)?.focus({ preventScroll: true });
        }}
      />
    );

  const button: Command = {
    ...{ id: 'chart', title: 'Chart settings', group: 'Chart', keys: '' },
    icon: <SlidersHorizontal size={16} />,
    keywords: ['format', 'options', 'axis', 'labels', 'legend', 'average', 'callout', 'line'],
    enabled: areCharts && isOn(),
    run: () =>
      open(
        all.map(({ widget }) => widget.id),
        wholeOf(all[0]!.widget.id),
      ),
  };

  /** For a right-click on a chart: what is about the point first, and then the settings of the part. */
  const menu: MenuEntry[] = [];
  if (one && charts && isOn()) {
    const { asked, own } = one.set;
    const { id } = one.widget;
    const about = pressed?.id === id ? pressed.pointed : wholeOf(id);
    const settings = charts.settings(asked.kind, !!asked.data.eachField);
    const set = (changes: Changes) => write([id], [changes]);
    const compare = compareWith(charts, settings, about, asked, own, set);
    menu.push(
      ...pointActions(charts, settings, about, asked, own, set),
      ...(compare ? [compare] : []),
      {
        ...button,
        id: 'chart.part',
        title:
          about.part === 'chart' || about.part === 'words'
            ? button.title
            : `${heading({ part: about.part }, asked)} settings`,
        run: () => open([id], about),
      },
    );
  }

  const found: Command[] =
    one && charts && isOn()
      ? searchFor(
          charts
            .settings(one.set.asked.kind, !!one.set.asked.data.eachField)
            .filter(({ key }) => !LEAVE.includes(key)),
          one.set.asked,
          one.set.own,
          (setting) => open([one.widget.id], wholeOf(one.widget.id), setting),
          (changes) => write([one.widget.id], [changes]),
          button.icon,
        )
      : [];

  /** Hears a right-click, before its menu opens. */
  const note = (e: MouseEvent) => {
    const target = e.target instanceof Element ? e.target : null;
    const id = target?.closest<HTMLElement>('.db-board [data-widget]')?.dataset.widget;
    const pointed = id && target ? partAt(target, e.clientX, e.clientY, true) : null;
    setPressed(id && pointed ? { id, pointed } : null);
  };
  return { context, popover, button, menu, found, note };
}
