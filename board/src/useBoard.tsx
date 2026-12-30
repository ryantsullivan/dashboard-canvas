// What a person can do on the board, besides dragging: one list that the menus, the keys and the command menu share.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Command } from '@canvas/design';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  BringToFront,
  CopyPlus,
  Group,
  LayoutTemplate,
  Redo2,
  SendToBack,
  Trash2,
  Undo2,
  Ungroup,
} from '@canvas/design/icons';
import {
  align,
  changed,
  makeRoom,
  neighbour,
  onPage,
  reflow,
  resized,
  spread,
  swap,
  tidy,
  NARROW,
  type Places,
  type Side,
} from './layout';
import { Lock, SelectAll, Unlock } from './icons';
import { COLUMNS, LEAST, around, clamp, readingOrder, type Widget } from './place';

/** Where the widgets of the open page are kept. `Edits` is one, and the live document can be another. */
export interface BoardChanges<W extends Widget> {
  /** The same array until something changes. */
  widgets: () => W[];
  subscribe: (listener: () => void) => () => void;
  /** One step to undo. With nothing for a widget, it is removed. Steps with the same `run` are one. */
  change: (title: string, next: Map<string, W | undefined>, run?: string) => void;
  /** Ends such a run. */
  endRun: () => void;
  undo: () => void;
  redo: () => void;
  /** What undo and redo would do, in a word or two. */
  readonly undoes?: string;
  readonly redoes?: string;
}

/** The keys that work on a widget itself. The sheet of keyboard shortcuts takes them as `more`. */
export const BOARD_KEYS: [heading: string, keys: [title: string, keys: string][]][] = [
  [
    'Place',
    [
      ['Next widget', 'Tab'],
      ['Move', 'ArrowRight'],
      ['Move further', 'Shift-ArrowRight'],
      ['Resize', 'Mod-ArrowRight'],
      ['Resize further', 'Mod-Shift-ArrowRight'],
      ['Keep selected, and go on', 'Space'],
      ['Edit, or go into a group', 'Enter'],
      ['Go to the toolbar', 'Alt-F10'],
      ['Clear the selection', 'Escape'],
    ],
  ],
];

export type Way = 'left' | 'right' | 'up' | 'down';

/** What `Board` needs, and what the page around it can use. */
export interface Boarding<W extends Widget> {
  widgets: W[];
  selected: ReadonlySet<string>;
  /** Selects these, and with one of a group the whole of it, unless `within`. */
  select: (ids: Iterable<string>, within?: boolean) => void;
  commands: Command[];
  /** One of `commands` by its id. */
  command: (id: string) => Command;
  /** What people call a widget. */
  nameOf: (widget: W) => string;
  narrow: boolean;
  setWidth: (width: number) => void;
  /** Puts widgets in new places, as one step. */
  place: (title: string, places: Places) => void;
  nudge: (way: Way, far: boolean, sizes: boolean) => void;
  /** What a screen reader says of the last change. */
  said: string;
}

/** How long after an arrow key the next one is still the same move, in milliseconds. */
const SAME_MOVE = 1000;
const FURTHER = 4;

const fresh = (id: string) => `${id.slice(0, 55).replace(/-[a-z0-9]{6}$/, '')}-${randomPart()}`;
const randomPart = () =>
  [...crypto.getRandomValues(new Uint8Array(6))].map((n) => (n % 36).toString(36)).join('');

export function useBoard<W extends Widget>(
  changes: BoardChanges<W>,
  /** For a page that knows a better name than the widget has. */
  nameOf: (widget: W) => string = (widget) => widget.name,
): Boarding<W> {
  const widgets = useSyncExternalStore(changes.subscribe, changes.widgets);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [width, setWidth] = useState(0);
  const [said, setSaid] = useState('');
  const narrow = width > 0 && width <= NARROW;
  // Someone else may have removed one.
  const selected = useMemo(() => {
    const there = new Set(widgets.filter((w) => picked.has(w.id)).map((w) => w.id));
    return there.size === picked.size ? picked : there;
  }, [widgets, picked]);

  const run = useRef<{
    key: string;
    widgets: W[];
    after?: W[];
    dx: number;
    dy: number;
    timer?: ReturnType<typeof setTimeout>;
  }>(null);
  const endRun = () => {
    if (!run.current) return;
    clearTimeout(run.current.timer);
    run.current = null;
    changes.endRun();
  };
  useEffect(() => () => clearTimeout(run.current?.timer), []);

  const select = (ids: Iterable<string>, within = false) => {
    const want = new Set(ids);
    if (!within) {
      const groups = new Set(widgets.filter((w) => w.group && want.has(w.id)).map((w) => w.group));
      for (const w of widgets) if (w.group && groups.has(w.group)) want.add(w.id);
    }
    if (want.size === selected.size && [...want].every((id) => selected.has(id))) return;
    endRun();
    setPicked(want);
  };

  const chosen = widgets.filter((w) => selected.has(w.id));
  const loose = chosen.filter((w) => !w.locked);
  const allLocked = chosen.length > 0 && !loose.length;
  const one = chosen.length === 1 ? chosen[0] : undefined;
  const name = (all: W[]) => (all.length === 1 ? nameOf(all[0]!) : `${all.length} widgets`);

  const write = (title: string, places: Places, key?: string) => {
    const now = changes.widgets();
    changes.change(
      title,
      new Map(
        now.flatMap((w) => {
          const place = places.get(w.id);
          return place ? [[w.id, { ...w, place }] as const] : [];
        }),
      ),
      key,
    );
  };
  const place = (title: string, places: Places) => {
    endRun();
    write(title, changed(widgets, places));
    if (chosen.length) {
      const at = around(chosen.map((w) => places.get(w.id) ?? w.place));
      setSaid(
        `${name(chosen)}: column ${Math.round(at.x) + 1}, row ${Math.round(at.y) + 1}, ` +
          `${Math.round(at.w)} wide, ${Math.round(at.h)} high`,
      );
    } else setSaid(title);
  };
  const mark = (title: string, each: (w: W) => W | undefined, of = chosen) => {
    endRun();
    changes.change(title, new Map(of.map((w) => [w.id, each(w)])));
    setSaid(`${title}: ${name(of)}`);
  };

  const nudge = (way: Way, far: boolean, sizes: boolean) => {
    // Nothing locked goes along, and in a narrow window the places that show are not the real ones.
    if (narrow || !chosen.length || loose.length < chosen.length) return;
    const key = `${sizes ? 'size' : 'move'} ${[...selected].join(' ')}`;
    if (run.current?.key !== key || run.current.after !== changes.widgets()) {
      endRun();
      run.current = { key, widgets: changes.widgets(), dx: 0, dy: 0 };
    }
    const it = run.current;
    const from = new Map(
      it.widgets.filter((w) => selected.has(w.id)).map((w) => [w.id, w.place] as const),
    );
    const places = [...from.values()];
    // One placed freely goes by less, for the last bit that a hand leaves.
    const step = (places.every((p) => p.free) && !far ? 0.25 : 1) * (far ? FURTHER : 1);
    const all = around(places);
    it.dx += way === 'left' ? -step : way === 'right' ? step : 0;
    it.dy += way === 'up' ? -step : way === 'down' ? step : 0;
    let next: Places;
    if (sizes) {
      it.dx = clamp(it.dx, LEAST - all.w, COLUMNS - all.x - all.w);
      it.dy = Math.max(it.dy, LEAST - all.h);
      const gives = way === 'left' || way === 'right' ? 'e' : 's';
      next = makeRoom(it.widgets, resized(from, 'es', it.dx, it.dy), { gives });
    } else {
      [it.dx, it.dy] = onPage(places, it.dx, it.dy);
      next = makeRoom(
        it.widgets,
        new Map([...from].map(([id, p]) => [id, { ...p, x: p.x + it.dx, y: p.y + it.dy }])),
      );
    }
    write(sizes ? 'Resize' : 'Move', next, key);
    it.after = changes.widgets();
    clearTimeout(it.timer);
    it.timer = setTimeout(endRun, SAME_MOVE);
    const at = around([...from.keys()].map((id) => next.get(id)!));
    setSaid(
      sizes
        ? `${name(chosen)}: ${at.w} wide, ${at.h} high`
        : `${name(chosen)}: column ${at.x + 1}, row ${at.y + 1}`,
    );
  };

  const icon = (Icon: typeof Undo2): ReactNode => <Icon size={16} aria-hidden="true" />;
  const several = loose.length > 1 && !narrow;
  const grouped = chosen.filter((w) => w.group);
  const together =
    chosen.length > 1 && !!chosen[0]!.group && new Set(chosen.map((w) => w.group)).size === 1;
  const free = chosen.length > 0 && chosen.every((w) => w.place.free);
  const layers = widgets.filter((w) => w.place.free).map((w) => w.place.layer ?? 0);

  const lines = (side: Side, title: string, Icon: typeof Undo2): Command => ({
    id: `align-${side}`,
    title,
    group: 'Arrange',
    icon: icon(Icon),
    keys: '',
    keywords: ['align', 'line up'],
    enabled: several,
    run: () => place(title, align(widgets, selected, side)),
  });
  const swaps = (way: Way, title: string, keys: string): Command => {
    const shown: Places = narrow
      ? reflow(widgets, width)
      : new Map(widgets.map((w) => [w.id, w.place]));
    const able = widgets.filter((w) => !w.place.free && !w.locked && !w.group).map((w) => w.id);
    const on = new Map([...shown].filter(([id]) => able.includes(id)));
    const other = one && on.has(one.id) ? neighbour(on, one.id, way) : undefined;
    return {
      id: `swap-${way}`,
      title,
      group: 'Arrange',
      keys,
      keywords: ['switch', 'exchange', 'reorder'],
      enabled: other !== undefined,
      run: () =>
        place(
          'Swap',
          swap(
            one!,
            widgets.find((w) => w.id === other)!,
          ),
        ),
    };
  };
  const layer = (title: string, id: string, Icon: typeof Undo2, to: () => number): Command => ({
    id,
    title,
    group: 'Arrange',
    icon: icon(Icon),
    keys: '',
    enabled: free && loose.length > 0 && layers.length > chosen.length,
    run: () => mark(title, (w) => ({ ...w, place: { ...w.place, layer: to() } }), loose),
  });

  const commands: Command[] = [
    {
      id: 'undo',
      title: 'Undo',
      group: 'Edit',
      icon: icon(Undo2),
      keys: 'Mod-Z',
      enabled: changes.undoes !== undefined,
      run: () => {
        endRun();
        setSaid(`Undid: ${changes.undoes}`);
        changes.undo();
      },
    },
    {
      id: 'redo',
      title: 'Redo',
      group: 'Edit',
      icon: icon(Redo2),
      keys: 'Mod-Shift-Z',
      alsoKeys: ['Mod-Y'],
      enabled: changes.redoes !== undefined,
      run: () => {
        endRun();
        setSaid(`Did again: ${changes.redoes}`);
        changes.redo();
      },
    },
    {
      id: 'select-all',
      title: 'Select all',
      group: 'Edit',
      icon: <SelectAll />,
      keys: 'Mod-A',
      enabled: widgets.length > 0,
      run: () => select(widgets.map((w) => w.id)),
    },
    {
      id: 'duplicate',
      title: 'Duplicate',
      group: 'Edit',
      icon: icon(CopyPlus),
      keys: 'Mod-D',
      keywords: ['copy'],
      enabled: chosen.length > 0,
      run: () => {
        endRun();
        const all = around(chosen.map((w) => w.place));
        const groups = new Map<string, string>();
        const copies = chosen.map((w) => {
          const copy = { ...w, id: fresh(w.id) };
          // Under the original, or a little beside one that is placed freely.
          copy.place = free
            ? {
                ...w.place,
                x: Math.min(w.place.x + 1, COLUMNS - w.place.w),
                y: w.place.y + 1,
                layer: Math.max(0, ...layers) + 1,
              }
            : { ...w.place, y: w.place.y + all.h };
          if (w.group) {
            // Copying one part of a group makes no second group of one.
            if (chosen.filter((o) => o.group === w.group).length > 1) {
              groups.set(w.group, groups.get(w.group) ?? fresh(w.group));
              copy.group = groups.get(w.group);
            } else delete copy.group;
          }
          delete copy.locked;
          return copy;
        });
        const next = makeRoom([...widgets, ...copies], new Map(copies.map((c) => [c.id, c.place])));
        changes.change(
          'Duplicate',
          new Map([...widgets, ...copies].map((w) => [w.id, { ...w, place: next.get(w.id)! }])),
        );
        setPicked(new Set(copies.map((c) => c.id)));
        setSaid(`Duplicated: ${name(chosen)}`);
      },
    },
    {
      id: 'delete',
      title: 'Delete',
      group: 'Edit',
      icon: icon(Trash2),
      keys: 'Delete',
      alsoKeys: ['Backspace'],
      keywords: ['remove'],
      enabled: loose.length > 0,
      run: () => mark('Delete', () => undefined, loose),
    },
    lines('left', 'Align left', AlignStartVertical),
    lines('center', 'Align center', AlignCenterVertical),
    lines('right', 'Align right', AlignEndVertical),
    lines('top', 'Align top', AlignStartHorizontal),
    lines('middle', 'Align middle', AlignCenterHorizontal),
    lines('bottom', 'Align bottom', AlignEndHorizontal),
    ...(['x', 'y'] as const).map((way): Command => {
      const title = way === 'x' ? 'Space evenly across' : 'Space evenly down';
      return {
        id: `spread-${way}`,
        title,
        group: 'Arrange',
        icon: icon(way === 'x' ? AlignHorizontalSpaceAround : AlignVerticalSpaceAround),
        keys: '',
        keywords: ['distribute'],
        enabled: several && loose.length > 2,
        run: () => place(title, spread(widgets, selected, way)),
      };
    }),
    swaps('left', 'Swap with the left one', 'Alt-Shift-ArrowLeft'),
    swaps('right', 'Swap with the right one', 'Alt-Shift-ArrowRight'),
    swaps('up', 'Swap with the one above', 'Alt-Shift-ArrowUp'),
    swaps('down', 'Swap with the one below', 'Alt-Shift-ArrowDown'),
    {
      id: 'group',
      title: 'Group',
      group: 'Arrange',
      icon: icon(Group),
      keys: 'Mod-G',
      enabled: chosen.length > 1 && !together,
      run: () => {
        const group = `group-${randomPart()}`;
        mark('Group', (w) => ({ ...w, group }));
      },
    },
    {
      id: 'ungroup',
      title: 'Ungroup',
      group: 'Arrange',
      icon: icon(Ungroup),
      keys: 'Mod-Shift-G',
      enabled: grouped.length > 0,
      run: () => {
        const groups = new Set(grouped.map((w) => w.group));
        mark(
          'Ungroup',
          (w) => ({ ...w, group: undefined }),
          widgets.filter((w) => w.group && groups.has(w.group)),
        );
      },
    },
    {
      id: 'lock',
      title: allLocked ? 'Unlock' : 'Lock',
      group: 'Arrange',
      icon: allLocked ? <Unlock /> : <Lock />,
      keys: 'Mod-Shift-L',
      keywords: ['lock', 'unlock', 'pin', 'fix'],
      enabled: chosen.length > 0,
      run: () => {
        const locked = loose.length > 0;
        mark(locked ? 'Lock' : 'Unlock', (w) => ({ ...w, locked: locked || undefined }));
      },
    },
    {
      id: 'free',
      title: 'Place freely',
      group: 'Arrange',
      keys: '',
      keywords: ['snap', 'grid', 'overlap', 'float'],
      checked: free,
      enabled: loose.length > 0 && !narrow,
      run: () => {
        const top = Math.max(0, ...layers) + 1;
        const next: Places = new Map(
          loose.map((w) => {
            const { x, y, w: wide, h } = w.place;
            if (!free) return [w.id, { ...w.place, free: true, layer: top }];
            const width = clamp(Math.round(wide), LEAST, COLUMNS);
            return [
              w.id,
              {
                x: clamp(Math.round(x), 0, COLUMNS - width),
                y: Math.max(0, Math.round(y)),
                w: width,
                h: Math.max(LEAST, Math.round(h)),
              },
            ];
          }),
        );
        place(free ? 'Place on the grid' : 'Place freely', free ? settle(widgets, next) : next);
      },
    },
    layer('Bring to front', 'front', BringToFront, () => Math.max(0, ...layers) + 1),
    layer('Send to back', 'back', SendToBack, () => Math.min(0, ...layers) - 1),
    {
      id: 'tidy',
      title: 'Tidy',
      group: 'Arrange',
      icon: icon(LayoutTemplate),
      keys: 'Mod-Shift-Y',
      keywords: ['clean up', 'arrange', 'layout', 'grid'],
      enabled: !narrow && widgets.some((w) => !w.locked),
      run: () => {
        endRun();
        const next = changed(widgets, tidy(widgets));
        write('Tidy', next);
        setSaid(next.size ? 'Tidied the page' : 'The page is tidy already');
      },
    },
  ];

  return {
    widgets,
    selected,
    select,
    commands,
    command: (id) => commands.find((c) => c.id === id)!,
    nameOf,
    narrow,
    setWidth,
    place,
    nudge,
    said,
  };
}

/** Several that come onto the grid at once, and may be over each other: one after the other. */
function settle(widgets: Widget[], next: Places): Places {
  let page = widgets;
  let all: Places = new Map();
  const order = readingOrder([...next].map(([id, place]) => ({ id, place })));
  for (const { id, place } of order) {
    all = makeRoom(page, new Map([[id, place]]));
    page = page.map((w) => ({ ...w, place: all.get(w.id)! }));
  }
  return all;
}
