import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ContextMenu,
  Toolbar,
  ToolbarButton,
  ToolbarSeparator,
  pressesKeys,
  typesIn,
  useToolbarPlace,
  type Box,
  type MenuEntry,
  type Opening,
} from '@canvas/design';
import { Drag, heightOf, put, type Grip, type Page, type Surface } from './drag';
import { NARROW, reflow, type Places } from './layout';
import { around, readingOrder, toPixels, type Place, type Widget } from './place';
import type { Boarding, Way } from './useBoard';
import { wordsIn } from './words';

export interface BoardProps<W extends Widget> {
  board: Boarding<W>;
  /** What the page is called, for a screen reader. */
  label: string;
  /** What a widget shows. Give the same function every time, or every widget is drawn again. */
  children: (widget: W) => ReactNode;
  /** Enter or a double-click on one widget. */
  onEdit?: (widget: W) => void;
  /** A double-click on one widget, where that is something else than Enter. `part` is what was under it. */
  onDouble?: (widget: W, part: Element) => void;
  /**
   * A click in a widget that was already selected, which is about a part of it. The part gets the click itself
   * too, as every element in a widget does. A press that became a drag is no click.
   */
  onInside?: (widget: W, part: Element) => void;
  /** What the toolbar of one widget begins with, such as its sentence. */
  tools?: (widget: W) => ReactNode;
  /** What the canvas adds to every toolbar and menu, such as Comment and Ask AI. */
  moreTools?: ReactNode;
  /** What a menu begins with, such as Copy and Paste. Duplicate joins the first group of a widget's menu. */
  firstMenu?: MenuEntry[][];
  moreMenu?: MenuEntry[][];
}

/** A press in one of these is theirs, and never starts a drag. */
const OWN =
  'button, input, select, textarea, a[href], summary, [contenteditable]:not([contenteditable="false"]), [data-own-press]';
const SIDES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const WAYS: [string, Way][] = [
  ['ArrowLeft', 'left'],
  ['ArrowRight', 'right'],
  ['ArrowUp', 'up'],
  ['ArrowDown', 'down'],
];
/** How far from the selection its toolbar can stand, with its own height, in pixels. */
const REACH = 160;
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * The widgets of a page, to drag, resize and choose. Their places are never in what React draws: `paint` sets
 * them, and during a drag `Drag` does, so that a frame costs only what moves.
 */
export function Board<W extends Widget>({
  board,
  label,
  children,
  onEdit,
  onDouble,
  onInside,
  tools,
  moreTools,
  firstMenu = [],
  moreMenu = [],
}: BoardProps<W>) {
  const { widgets, selected, narrow } = board;
  const view = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const marks = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const width = useRef(0);
  const drag = useRef<Drag>(null);
  const [dragging, setDragging] = useState(false);
  /** The press that ends a drag is no click on what is under it. */
  const dragged = useRef(false);
  /** The keys that focus brings with a press select nothing by themselves. */
  const pressing = useRef(false);
  /** The widget that was selected before the press. */
  const inside = useRef<string | null>(null);
  /** Kept with Space while the keys go on to others. */
  const kept = useRef<string[]>([]);

  const ordered = useMemo(() => readingOrder(widgets), [widgets]);
  const element = (id: string) =>
    area.current?.querySelector<HTMLElement>(`:scope > [data-widget="${CSS.escape(id)}"]`) ??
    undefined;

  const latest = useRef({ board, page: undefined as Page | undefined });
  latest.current.board = board;
  /** The page as it shows, made anew only when something of it changed. */
  const page = (): Page => {
    const { board: now, page: had } = latest.current;
    if (had?.widgets === now.widgets && had.width === width.current) return had;
    const isNarrow = width.current <= NARROW;
    const shown: Places = isNarrow
      ? reflow(now.widgets, width.current)
      : new Map(now.widgets.map((w) => [w.id, w.place]));
    return (latest.current.page = {
      widgets: now.widgets,
      shown,
      narrow: isNarrow,
      width: width.current,
    });
  };

  const paint = () => {
    if (!area.current || !width.current) return;
    if (drag.current?.live) return drag.current.again();
    const { shown } = page();
    const fresh: HTMLElement[] = [];
    for (const [id, place] of shown) {
      const el = element(id);
      if (!el) continue;
      if (!el.style.width) {
        // A new one stands in its place at once.
        el.style.transition = 'none';
        fresh.push(el);
      }
      put(el, toPixels(place, width.current));
    }
    if (fresh.length) {
      // The browser has to take those places first, or it would still slide to them.
      void area.current.offsetWidth;
      for (const el of fresh) el.style.transition = '';
    }
    area.current.style.height = `${heightOf(shown.values())}px`;
    const held = [...latest.current.board.selected].flatMap((id) => shown.get(id) ?? []);
    if (held.length && frame.current) put(frame.current, toPixels(around(held), width.current));
  };

  useLayoutEffect(paint);
  const paints = useRef(paint);
  paints.current = paint;
  useLayoutEffect(() => {
    const el = area.current!;
    const measure = () => {
      if (el.clientWidth === width.current) return;
      width.current = el.clientWidth;
      el.dataset.settling = '';
      paints.current();
      latest.current.board.setWidth(width.current);
    };
    measure();
    const sized = new ResizeObserver(measure);
    sized.observe(el);
    return () => sized.disconnect();
  }, []);
  // The first places, and those after the window changed, are taken without a slide.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const el = area.current;
      if (el?.dataset.settling === undefined) return;
      // The browser has to take the new places first, or it would still slide to them.
      void el.offsetWidth;
      delete el.dataset.settling;
    });
    return () => cancelAnimationFrame(id);
  });
  useEffect(() => () => drag.current?.cancel(), []);

  // The order in the page is the order on the screen, and an element that is moved in it loses the keys.
  const focused = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = focused.current;
    if (id && document.activeElement === document.body) element(id)?.focus({ preventScroll: true });
  }, [ordered]);

  const surface = (): Surface | null =>
    view.current && area.current && marks.current && frame.current
      ? {
          view: view.current,
          board: area.current,
          marks: marks.current,
          frame: frame.current,
          element,
        }
      : null;

  const start = (e: PointerEvent, grip: Grip, onPress?: () => void) => {
    drag.current?.cancel();
    drag.current = new Drag(e.nativeEvent, grip, {
      surface,
      page,
      onPick: (ids) => latest.current.board.select(ids),
      onEnd: (dropped) => {
        const was = drag.current;
        drag.current = null;
        setDragging(false);
        if (!was?.live) return onPress?.();
        dragged.current = true;
        setTimeout(() => (dragged.current = false));
        if (dropped) latest.current.board.place(dropped.title, dropped.places);
        else paints.current();
      },
    });
  };
  // The toolbar goes as soon as a drag is one.
  const watch = () => {
    if (drag.current?.live && !dragging) setDragging(true);
  };

  const widgetAt = (target: EventTarget | null) => {
    const el = target instanceof Element ? target.closest<HTMLElement>('[data-widget]') : null;
    return el && area.current?.contains(el) ? el : null;
  };

  const press = (e: PointerEvent<HTMLDivElement>) => {
    pressing.current = true;
    setTimeout(() => (pressing.current = false));
    if (e.button !== 0 || (isMac && e.ctrlKey) || !e.isPrimary) return;
    const target = e.target as Element;
    const sides = target.closest<HTMLElement>('[data-sides]')?.dataset.sides;
    const locked = (ids: Iterable<string>) => {
      const all = new Set(ids);
      return widgets.some((w) => all.has(w.id) && w.locked);
    };
    if (sides) {
      e.preventDefault();
      return start(e, { kind: 'size', ids: [...selected], sides });
    }
    const el = widgetAt(target);
    const id = el?.dataset.widget;
    kept.current = [];
    inside.current = id && !e.shiftKey && selected.size === 1 && selected.has(id) ? id : null;
    if (!el || !id) {
      focused.current = null;
      const before = e.shiftKey ? [...selected] : [];
      return start(e, { kind: 'pick', before }, () => board.select(before));
    }
    const group = widgets.find((w) => w.id === id)?.group;
    const whole = group ? widgets.filter((w) => w.group === group).map((w) => w.id) : [id];
    const had = selected.has(id);
    // Beside one that was chosen within its group, a press chooses the next one, and not the group again.
    const within =
      !had && whole.length > 1 && selected.size === 1 && whole.some((w) => selected.has(w));
    if (e.shiftKey) {
      // No words are picked from where the last press was.
      e.preventDefault();
      el.focus({ preventScroll: true });
      const others = [...selected].filter((other) => !whole.includes(other));
      return board.select(had ? others : [...others, ...whole]);
    }
    if (!had) board.select([id], within);
    if (target.closest(OWN)) return;
    const ids = had ? [...selected] : within ? [id] : whole;
    // Pressed without a drag, one of several is chosen alone: first its group, and then the widget in it.
    const alone = () => {
      if (!had || !whole.every((w) => selected.has(w))) return;
      if (selected.size > whole.length) latest.current.board.select([id]);
      else if (whole.length > 1) latest.current.board.select([id], true);
    };
    if (!locked(ids)) start(e, { kind: 'move', ids }, alone);
    else alone();
  };

  const into = (widget: W, part?: Element) => {
    if (part && onDouble) onDouble(widget, part);
    else if (widget.group && selected.size > 1) board.select([widget.id], true);
    else onEdit?.(widget);
  };

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const native = e.nativeEvent;
    if (e.defaultPrevented || drag.current?.live || native.isComposing) return;
    const el = widgetAt(e.target);
    const widget = widgets.find((w) => w.id === el?.dataset.widget);
    if (e.key === 'Escape' && selected.size && !typesIn(e.target)) {
      e.preventDefault();
      kept.current = [];
      // From inside a widget to the widget, from one in a group to the group, and then to nothing.
      if (el && e.target !== el) return el.focus();
      if (widget?.group && selected.size === 1) return board.select([widget.id]);
      return board.select([]);
    }
    // In a widget, its own controls have their keys.
    if (!widget || e.target !== el) return;
    if (pressesKeys(native, 'Alt-F10')) {
      const button = bar.current?.querySelector<HTMLElement>(
        'button:not(:disabled), input, select',
      );
      if (button) e.preventDefault();
      return button?.focus();
    }
    if (pressesKeys(native, 'Enter')) {
      e.preventDefault();
      if (!selected.has(widget.id)) return board.select([widget.id]);
      return into(widget);
    }
    if (e.key === ' ') {
      e.preventDefault();
      if (e.repeat) return;
      const has = kept.current.includes(widget.id);
      kept.current = has
        ? kept.current.filter((id) => id !== widget.id)
        : [...kept.current, widget.id];
      return board.select(has ? kept.current : [...kept.current, widget.id]);
    }
    if (!selected.size) return;
    for (const [key, way] of WAYS) {
      for (const [held, far, sizes] of [
        ['', false, false],
        ['Shift-', true, false],
        ['Mod-', false, true],
        ['Mod-Shift-', true, true],
      ] as const) {
        if (!pressesKeys(native, held + key)) continue;
        e.preventDefault();
        return board.nudge(way, far, sizes);
      }
    }
  };

  const bar = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<MenuEntry[][]>([]);
  const menuFor = (ids: ReadonlySet<string>): MenuEntry[][] => {
    const by = latest.current.board.command;
    if (!ids.size)
      return [...firstMenu, [by('undo'), by('redo')], [by('select-all'), by('tidy')], ...moreMenu];
    const [first = [], ...next] = firstMenu;
    const able = (...names: string[]) => names.map(by).filter((c) => c.enabled);
    const line = [
      able('align-left', 'align-center', 'align-right'),
      able('align-top', 'align-middle', 'align-bottom'),
      able('spread-x', 'spread-y'),
    ].filter((g) => g.length);
    const swaps = able('swap-left', 'swap-right', 'swap-up', 'swap-down');
    return [
      [...first, ...able('duplicate')],
      ...next,
      [
        ...(line.length ? [{ id: 'line-up', title: 'Line up', within: line }] : []),
        ...(swaps.length ? [{ id: 'swap', title: 'Swap', within: [swaps] }] : []),
        ...able('group', 'ungroup', 'front', 'back'),
      ],
      able('free', 'lock'),
      ...moreMenu,
      able('delete'),
    ];
  };
  // The commands of what was just selected come with the next drawing, before the menu shows.
  const [open, setOpen] = useState(0);
  useLayoutEffect(() => {
    if (open) setMenu(menuFor(latest.current.board.selected));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a menu that is open does not change under the hand
  }, [open]);
  const opens = ({ target, byKeys }: Opening) => {
    drag.current?.cancel();
    const id = widgetAt(target)?.dataset.widget;
    if (!id) {
      // The keys go to the page as the menu closes, and not to a widget that had them, which would select it.
      focused.current = null;
      board.select([]);
    } else if (!selected.has(id)) board.select([id]);
    setOpen((n) => n + 1);
    if (!byKeys || !id) return;
    const box = element(id)!.getBoundingClientRect();
    return { x: box.left + 16, y: Math.max(box.top, 0) + 16 };
  };

  /** Where these are on the screen, or will be once they have slid there. */
  const onScreen = (places: Place[]): Box => {
    const box = area.current!.getBoundingClientRect();
    const at = toPixels(around(places), width.current);
    const [left, top] = [box.left + at.left, box.top + at.top];
    return { left, top, right: left + at.width, bottom: top + at.height };
  };
  /** The words of the other widgets that the toolbar could come to stand on. */
  const wordsNear = (it: Box): Box[] =>
    widgets.flatMap((w) => {
      const place = page().shown.get(w.id);
      const el = !selected.has(w.id) && place && element(w.id);
      if (!el) return [];
      const at = onScreen([place]);
      if (at.bottom < it.top - REACH || at.top > it.bottom + REACH) return [];
      return wordsIn(el, at);
    });

  const chosen = widgets.filter((w) => selected.has(w.id));
  const one = chosen.length === 1 ? chosen[0] : undefined;
  const single = one ? tools?.(one) : null;
  const showsBar =
    !dragging && !narrow && (chosen.length > 1 || (!!one && (!!single || !!moreTools)));
  const isLocked = chosen.some((w) => w.locked);

  return (
    <div className="db" onPointerMoveCapture={watch}>
      <ContextMenu
        label={chosen.length ? 'Widget' : 'This page'}
        groups={menu}
        onOpen={opens}
        onClosed={() => {
          const id = focused.current;
          ((id && element(id)) || view.current)?.focus({ preventScroll: true });
        }}
      >
        <div
          ref={view}
          className="db-view"
          tabIndex={-1}
          onPointerDown={press}
          onKeyDown={keys}
          onClickCapture={(e) => {
            if (!dragged.current) return;
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            const id = widgetAt(e.target)?.dataset.widget;
            const widget = widgets.find((w) => w.id === id);
            if (widget && id === inside.current) onInside?.(widget, e.target as Element);
            inside.current = null;
          }}
          onDoubleClick={(e) => {
            const id = widgetAt(e.target)?.dataset.widget;
            const widget = widgets.find((w) => w.id === id);
            const part = e.target as Element;
            if (widget && !part.closest(OWN)) into(widget, part);
          }}
        >
          <div
            ref={area}
            className="db-board"
            role="group"
            aria-label={label}
            data-settling=""
            data-narrow={narrow || undefined}
            onFocus={(e) => {
              const id = widgetAt(e.target)?.dataset.widget;
              focused.current = id ?? null;
              if (!id || pressing.current || e.target !== element(id) || selected.has(id)) return;
              board.select([...kept.current, id]);
            }}
          >
            {ordered.map((w) => (
              <Cell
                key={w.id}
                widget={w}
                name={board.nameOf(w)}
                selected={selected.has(w.id)}
                draw={children as (w: Widget) => ReactNode}
              />
            ))}
            <div
              ref={frame}
              className="db-frame"
              hidden={!chosen.length}
              data-several={chosen.length > 1 || undefined}
            >
              {!isLocked &&
                !narrow &&
                SIDES.map((sides) => <span key={sides} data-sides={sides} aria-hidden="true" />)}
            </div>
            <div ref={marks} className="db-marks" aria-hidden="true" />
          </div>
        </div>
      </ContextMenu>
      {showsBar && (
        <Tools
          bar={bar}
          view={view}
          back={() =>
            (element(focused.current ?? '') ?? view.current)?.focus({ preventScroll: true })
          }
          over={() => [onScreen(chosen.map((w) => page().shown.get(w.id)!))]}
          avoid={() => wordsNear(onScreen(chosen.map((w) => page().shown.get(w.id)!)))}
        >
          {one ? single : <Several command={board.command} />}
          {moreTools && (!one || single) && <ToolbarSeparator />}
          {moreTools}
        </Tools>
      )}
      <p className="dc-sr-only" role="status">
        {board.said}
      </p>
    </div>
  );
}

/** One widget. What it shows is drawn again only when something other than its place changed. */
const Cell = memo(function Cell({
  widget,
  name,
  selected,
  draw,
}: {
  widget: Widget;
  name: string;
  selected: boolean;
  draw: (w: Widget) => ReactNode;
}) {
  const { id, locked, group, place } = widget;
  const about = [selected && 'selected', locked && 'locked', group && 'in a group'];
  return (
    <div
      className="db-widget"
      data-widget={id}
      data-selected={selected || undefined}
      data-free={place.free || undefined}
      style={place.free ? { zIndex: `calc(var(--db-free) + ${place.layer ?? 0})` } : undefined}
      role="group"
      aria-roledescription="widget"
      aria-label={[name, ...about.filter(Boolean)].join(', ')}
      tabIndex={0}
    >
      <Shown widget={widget} draw={draw} />
    </div>
  );
});

const Shown = memo(
  function Shown({ widget, draw }: { widget: Widget; draw: (w: Widget) => ReactNode }) {
    return draw(widget);
  },
  (a, b) => {
    if (a.draw !== b.draw) return false;
    const [p, q] = [a.widget, b.widget] as unknown as Record<string, unknown>[];
    const fields = new Set([...Object.keys(p!), ...Object.keys(q!)]);
    return [...fields].every(
      (f) => f === 'place' || f === 'group' || f === 'locked' || p![f] === q![f],
    );
  },
);

function Several({ command }: { command: Boarding<Widget>['command'] }) {
  const button = (id: string) => {
    const { title, keys, enabled, icon, run } = command(id);
    return (
      <ToolbarButton key={id} label={title} shortcut={keys} disabled={!enabled} onClick={run}>
        {icon}
      </ToolbarButton>
    );
  };
  return (
    <>
      {['align-left', 'align-center', 'align-right'].map(button)}
      <ToolbarSeparator />
      {['align-top', 'align-middle', 'align-bottom'].map(button)}
      <ToolbarSeparator />
      {button(command('group').enabled ? 'group' : 'ungroup')}
    </>
  );
}

function Tools({
  bar,
  view,
  over,
  avoid,
  back,
  children,
}: {
  bar: RefObject<HTMLDivElement | null>;
  view: RefObject<HTMLDivElement | null>;
  over: Parameters<typeof useToolbarPlace>[1]['over'];
  avoid: () => Box[];
  /** Gives the keys back to the widget. */
  back: () => void;
  children: ReactNode;
}) {
  useToolbarPlace(bar, { view: () => view.current, over, avoid });
  return (
    <div ref={bar} className="db-tools">
      <Toolbar
        role="toolbar"
        aria-label="Selection"
        // The keys stay with the widget.
        onPointerDown={(e) => {
          if (!typesIn(e.target)) e.preventDefault();
        }}
        onMouseDown={(e) => {
          if (!typesIn(e.target)) e.preventDefault();
        }}
        onKeyDown={(e) => {
          if (typesIn(e.target)) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            return back();
          }
          const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (!by) return;
          e.preventDefault();
          const all = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')];
          const at = all.indexOf(document.activeElement as HTMLElement);
          all[(at + by + all.length) % all.length]?.focus();
        }}
      >
        {children}
      </Toolbar>
    </div>
  );
}
