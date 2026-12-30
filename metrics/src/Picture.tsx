// The picture of the data: each table as a card with its fields, and a line for each link. A field that is dragged onto
// one of another table links the two. What is pressed opens on the right.
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { ContextMenu, type Command } from '@canvas/design';
import {
  CalendarDays,
  LayoutTemplate,
  Link,
  ListTree,
  Plus,
  Sigma,
  Table as TableSign,
  Trash2,
  TriangleAlert,
  Unlink,
} from '@canvas/design/icons';
import type { ModelEdit, ModelView } from '@canvas/design/model';
import type { About } from './about.ts';
import { FinderAt, alongList, entry, fieldSections, type Section } from './Choose.tsx';
import { AddData, type DataFiles } from './Data.tsx';
import { WorkedOut } from './DataList.tsx';
import { doingWith } from './doing.ts';
import { FROM_PICTURE, type FromPicture } from './drags.ts';
import { beginInKey } from './levels.ts';
import { fieldKeyOf } from './Field.tsx';
import { joinField } from './formula.ts';
import {
  HEAD,
  ROW,
  WIDTH,
  arranged,
  columnKeyOf,
  heightOf,
  lineBetween,
  linkInKey,
  linkKeyOf,
  shownOf,
  tableOfSide,
  type LinkIn,
  type Spot,
  type TableIn,
} from './links.ts';
import { firstOf } from './naming.ts';
import { allFields, fitText, linkText } from './Tables.tsx';
import { KIND_SIGNS, sortOfKind } from './words.ts';

export interface PictureProps {
  view: ModelView;
  about: About;
  /** The key of what is open on the right. */
  open?: string;
  editable?: boolean;
  onOpen: (key: string, isFresh?: boolean) => void;
  /** A press beside everything. */
  onLeave: () => void;
  /** Opens the calendar and the currency, which are of all tables. */
  onData: () => void;
  onEdit: (edits: ModelEdit[]) => void | Promise<unknown>;
  files: DataFiles;
  /** Asks for a file at once, for whoever came here to add one, and what is called then. */
  asksFile?: boolean;
  onAsked?: () => void;
  /** Commenting on something, and asking the AI about it, beginning with these words. */
  talk?: (words: string) => Command[];
  /** Where people put the tables is kept under this name, on their own computer. */
  keptAs: string;
}

type Spots = Record<string, Spot>;

/** Where somebody put the tables. The others stand where they are put by themselves. */
function useMoved(keptAs: string): [Spots, (next: Spots) => void] {
  const key = `dashboard-canvas tables ${keptAs}`;
  const [moved, setMoved] = useState<Spots>(() => {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
      return Object.fromEntries(
        Object.entries(kept as Spots).filter(
          ([, spot]) => Number.isFinite(spot?.x) && Number.isFinite(spot?.y),
        ),
      );
    } catch {
      return {};
    }
  });
  return [
    moved,
    (next) => {
      setMoved(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // They stay there until the page closes.
      }
    },
  ];
}

const inTable = (table: string) => (field: string) =>
  field.toLowerCase().startsWith(joinField(table, '').slice(0, -1).toLowerCase());
/** So far the pointer goes before a press is a drag. */
const DRAG = 4;
const STEP = 16;

type Dragging =
  | { is: 'table'; name: string; from: Spot; by: Spot }
  /** `takes` is a panel that it can go into. */
  | {
      is: 'field';
      field: string;
      at: Spot;
      over: string | null;
      takes: Element | null;
      y: number;
    };

export function Picture(props: PictureProps) {
  const { view, about, open, editable = true, onOpen, onLeave, onEdit, files, talk } = props;
  const { tables, links } = about;
  const [moved, setMoved] = useMoved(props.keptAs);
  const [whole, setWhole] = useState<string[]>([]);
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [linksFrom, setLinksFrom] = useState<{ field: string; at: DOMRect } | null>(null);
  const [newIn, setNewIn] = useState<{ table: string; at: DOMRect } | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const doing = doingWith(about, view, onEdit, onOpen);
  const link = (one: string, other: string) => setProblem(doing.link([one], [other]));
  const press = (key: string) => {
    setProblem(null);
    onOpen(key);
  };

  const cards = useMemo(() => {
    const all = tables.map((table) => {
      const columns = shownOf(table, links, whole.includes(table.name));
      const more = (table.columns?.length ?? 0) - columns.length;
      // A line for what is not a field: that there is more, or that there is nothing yet.
      const rows = columns.length + (more > 0 || !table.columns ? 1 : 0);
      return { table, name: table.name, columns, more, height: heightOf(rows) };
    });
    const own = arranged(all, links);
    return all.map((card) => ({ ...card, spot: own.get(card.name)! }));
  }, [tables, links, whole]);
  const spotOf = ({ name, spot }: (typeof cards)[number]): Spot => {
    const at = moved[name] ?? spot;
    if (dragging?.is !== 'table' || dragging.name !== name) return at;
    return {
      x: Math.max(0, dragging.from.x + dragging.by.x),
      y: Math.max(0, dragging.from.y + dragging.by.y),
    };
  };
  const placed = cards.map((card) => ({ ...card, spot: spotOf(card) }));
  /** The left edge of the card, and the middle of the line of a field. */
  const spotOfField = (field: string): Spot | null => {
    const card = placed.find(({ name }) => inTable(name)(field));
    const at = card?.columns.findIndex(
      ({ name }) => joinField(card.name, name).toLowerCase() === field.toLowerCase(),
    );
    if (!card || at === undefined) return null;
    const { x, y } = card.spot;
    return { x, y: at < 0 ? y + HEAD / 2 : y + HEAD + at * ROW + ROW / 2 };
  };
  const lines = links.flatMap((one) => {
    // A part of the calendar has no card.
    const pairs = one.from.flatMap((from, at) => {
      const [a, b] = [spotOfField(from), spotOfField(one.to[at]!)];
      return a && b ? [lineBetween(a, b)] : [];
    });
    return pairs.length ? [{ link: one, pairs, isOpen: isOpenLink(open, one) }] : [];
  });
  const size = {
    width: Math.max(0, ...placed.map(({ spot }) => spot.x + WIDTH)) + 32,
    height: Math.max(0, ...placed.map(({ spot, height }) => spot.y + height)) + 32,
  };

  // What is opened from elsewhere, such as the list on the left, comes into view.
  const shownOpen = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!open || shownOpen.current === open) return;
    shownOpen.current = open;
    area.current
      ?.querySelector(`[data-key="${CSS.escape(open.toLowerCase())}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [open]);

  const inArea = ({ clientX, clientY }: { clientX: number; clientY: number }): Spot => {
    const { left, top } = area.current!.getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  };
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  /** Follows the pointer until it is let go. A press that does not move stays a press. */
  const follow = (
    e: ReactPointerEvent,
    moves: (e: PointerEvent, by: Spot) => Dragging,
    drops: (last: Dragging) => void,
  ) => {
    // A finger scrolls. Its long press has the menu, which does the same.
    if (e.button !== 0 || e.pointerType === 'touch' || !editable) return;
    const began = inArea(e);
    let last: Dragging | null = null;
    const move = (e: PointerEvent) => {
      const now = inArea(e);
      const by = { x: now.x - began.x, y: now.y - began.y };
      if (!last && Math.hypot(by.x, by.y) < DRAG) return;
      last = moves(e, by);
      setDragging(last);
    };
    const end = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', end);
      removeEventListener('keydown', escape, true);
      stop.current = null;
      tell(null, { field: '', y: null, isDropped: false });
      setDragging(null);
    };
    const up = () => {
      end();
      if (!last) return;
      // The press that ends a drag opens nothing.
      const hush = (e: MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
      };
      addEventListener('click', hush, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', hush, true));
      drops(last);
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      end();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', end);
    addEventListener('keydown', escape, true);
    stop.current = end;
  };
  const dragTable = (e: ReactPointerEvent, name: string, from: Spot) =>
    follow(
      e,
      (_, by) => ({ is: 'table', name, from, by }),
      (last) => {
        if (last.is === 'table')
          place(name, { x: last.from.x + last.by.x, y: last.from.y + last.by.y });
      },
    );
  const place = (name: string, { x, y }: Spot) =>
    setMoved({
      ...moved,
      [name]: { x: Math.max(0, Math.round(x / 8) * 8), y: Math.max(0, Math.round(y / 8) * 8) },
    });
  /** The panel that a field is over. It hears when that has left, too. */
  const taking = useRef<Element | null>(null);
  const tell = (to: Element | null, detail: FromPicture) => {
    const say = (one: Element | null, detail: FromPicture) =>
      one?.dispatchEvent(new CustomEvent(FROM_PICTURE, { detail }));
    if (taking.current !== to) say(taking.current, { ...detail, y: null });
    say(to, detail);
    taking.current = detail.isDropped ? null : to;
  };
  const dragField = (e: ReactPointerEvent, field: string, table: string) =>
    follow(
      e,
      (now) => {
        const under = document
          .elementFromPoint(now.clientX, now.clientY)
          ?.closest<HTMLElement>('[data-field]')?.dataset.field;
        const over = under && !inTable(table)(under) ? under : null;
        const takes =
          document.elementFromPoint(now.clientX, now.clientY)?.closest('[data-takes-field]') ??
          null;
        tell(takes, { field, y: now.clientY, isDropped: false });
        return { is: 'field', field, at: inArea(now), over, takes, y: now.clientY };
      },
      (last) => {
        if (last.is !== 'field') return;
        if (last.over) link(field, last.over);
        tell(last.takes, { field, y: last.y, isDropped: true });
      },
    );

  const arrange = entry('arrange', 'Arrange tables', () => setMoved({}), {
    icon: <LayoutTemplate size={16} />,
    enabled: Object.keys(moved).length > 0,
  });
  const rectOf = (selector: string) =>
    area.current?.querySelector(selector)?.getBoundingClientRect() ?? new DOMRect();
  /** A menu gives the keys back first, and then the list opens in its place. */
  const next = (run: () => void) => () => setTimeout(run);
  const ofTable = (table: TableIn) => [
    [
      entry(
        'field',
        'New field…',
        next(() =>
          setNewIn({
            table: table.name,
            at: rectOf(`[data-key="${CSS.escape(table.key.toLowerCase())}"]`),
          }),
        ),
        { icon: <Plus size={16} />, enabled: editable && !!table.columns },
      ),
      arrange,
    ],
    talk?.(`${table.name}: `) ?? [],
    [
      entry('remove', 'Remove from the data', () => doing.removeTable(table), {
        icon: <Trash2 size={16} />,
        enabled: editable,
      }),
    ],
  ];
  const ofField = (field: string, table: string, name: string, isDate: boolean) => [
    [
      entry(
        'link',
        'Link to another table…',
        next(() => setLinksFrom({ field, at: rectOf(`[data-field="${CSS.escape(field)}"]`) })),
        { icon: <Link size={16} />, enabled: editable && about.known.tables.length > 1 },
      ),
      entry('metric', 'New metric', () => doing.metric(firstOf({ field }, about.known.tables)), {
        icon: <Sigma size={16} />,
        enabled: editable,
      }),
      entry('field', 'New field from this', () => doing.field(table, field), {
        icon: <TableSign size={16} />,
        enabled: editable,
      }),
      ...(isDate
        ? []
        : [
            entry('hierarchy', 'Hierarchy from this', () => doing.hierarchy(field), {
              icon: <ListTree size={16} />,
              enabled: editable,
            }),
          ]),
    ],
    talk?.(`${name}: `) ?? [],
  ];
  const ofLink = (one: LinkIn) => [
    talk?.(`${linkText(about, one)}: `) ?? [],
    [
      entry('remove', 'Remove the link', () => void doing.edit([{ op: 'remove', key: one.key }]), {
        icon: <Unlink size={16} />,
        enabled: editable,
      }),
    ],
  ];
  const sections: Section[] = linksFrom
    ? fieldSections(
        allFields(about, (table) => !inTable(table)(linksFrom.field)),
        (to) => link(linksFrom.field, to),
      )
    : [];
  const keysOnTable = (e: KeyboardEvent<HTMLElement>, name: string, { x, y }: Spot) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      e.key
    ];
    if (!by || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !editable) return alongList(e);
    e.preventDefault();
    place(name, { x: x + by[0]! * STEP, y: y + by[1]! * STEP });
  };
  /** The levels of the hierarchy that is open. */
  const inOpen = new Set(
    about.levels.find(({ key }) => key === open)?.fields.map((one) => one.toLowerCase()) ??
      (open && beginInKey(open) ? [beginInKey(open)!.toLowerCase()] : []),
  );
  const loose = editable && about.known.tables.length > 1 && isLoose(tables, links);

  if (!tables.length) return <NoTables {...props} editable={editable} />;
  return (
    <div
      className="dm-model"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.stopPropagation();
        setProblem(null);
        onLeave();
      }}
    >
      <div className="dm-model-top">
        {editable && <AddData {...files} name="Add a file" />}
        <button type="button" className="dm-add" onClick={props.onData}>
          <CalendarDays size={14} aria-hidden="true" />
          Calendar and money
        </button>
        <p className={problem ? 'dm-problem' : 'dm-says'} role={problem ? 'alert' : undefined}>
          {problem ??
            (loose && 'Drag a field onto the same field of another table to link the two.')}
        </p>
      </div>
      <ContextMenu label="Data model" groups={[[arrange]]}>
        <div
          className="dm-model-page"
          onClick={(e) => {
            const on = e.target as Element;
            // A press in a menu comes by here too, though the menu is not in the page.
            if (!e.currentTarget.contains(on)) return;
            if (on.closest('.dm-table, .dm-joint, path')) return;
            setProblem(null);
            onLeave();
          }}
        >
          <div ref={area} className="dm-model-area" style={size}>
            <svg aria-hidden="true" {...size}>
              {lines.map(({ link: one, pairs, isOpen }) => (
                <g
                  key={one.key}
                  data-open={isOpen || undefined}
                  data-wrong={isWrong(one) || undefined}
                >
                  {pairs.map(({ path }, at) => (
                    <g key={at}>
                      <path className="dm-near" d={path} onClick={() => press(linkKeyOf(one))} />
                      <path d={path} />
                    </g>
                  ))}
                </g>
              ))}
              {dragging?.is === 'field' && (
                <path className="dm-drawn" d={drawn(spotOfField(dragging.field)!, dragging.at)} />
              )}
            </svg>
            {placed.map(({ table, name, columns, more, height, spot }) => {
              const key = table.key;
              return (
                <section
                  key={key}
                  className="dm-table"
                  aria-label={name}
                  data-open={key === open || undefined}
                  data-moves={(dragging?.is === 'table' && dragging.name === name) || undefined}
                  style={{ left: spot.x, top: spot.y, width: WIDTH, height }}
                  onKeyDown={(e) => keysOnTable(e, name, spot)}
                >
                  <ContextMenu label={name} groups={ofTable(table)}>
                    <button
                      type="button"
                      className="dm-table-name"
                      data-key={key.toLowerCase()}
                      aria-current={key === open || undefined}
                      onClick={() => press(key)}
                      onPointerDown={(e) => dragTable(e, name, spot)}
                    >
                      {name}
                    </button>
                  </ContextMenu>
                  {!table.columns && <p className="dm-says">No data yet</p>}
                  <ul>
                    {columns.map((column) => {
                      const field = joinField(name, column.name);
                      const own = column.isWorkedOut ? fieldKeyOf(field) : columnKeyOf(field);
                      const [sign, kind] = KIND_SIGNS[sortOfKind(column.kind)];
                      const isOver = dragging?.is === 'field' && dragging.over === field;
                      return (
                        <li key={field}>
                          <ContextMenu
                            label={column.name}
                            groups={ofField(
                              field,
                              name,
                              column.name,
                              sortOfKind(column.kind) === 'date',
                            )}
                          >
                            <button
                              type="button"
                              className="dm-item"
                              tabIndex={-1}
                              data-field={field}
                              data-key={own.toLowerCase()}
                              data-over={isOver || undefined}
                              data-level={inOpen.has(field.toLowerCase()) || undefined}
                              aria-current={own === open || undefined}
                              onClick={() => press(own)}
                              onPointerDown={(e) => dragField(e, field, name)}
                            >
                              <span
                                className="dm-kind"
                                role="img"
                                aria-label={column.doubt ? 'Has a question' : kind}
                              >
                                {column.doubt ? '?' : sign}
                              </span>
                              <span>{column.name}</span>
                              {column.isWorkedOut && <WorkedOut />}
                            </button>
                          </ContextMenu>
                        </li>
                      );
                    })}
                  </ul>
                  {more > 0 && (
                    <button
                      type="button"
                      className="dm-item"
                      tabIndex={-1}
                      onClick={() => setWhole([...whole, name])}
                    >
                      <span>Show {more} more</span>
                    </button>
                  )}
                </section>
              );
            })}
            {ends(lines).map(({ says, at: { x, y }, isLeft }) => (
              <span
                key={`${says} ${x} ${y}`}
                className="dm-end"
                aria-hidden="true"
                data-left={isLeft || undefined}
                style={{ left: x, top: y }}
              >
                {says}
              </span>
            ))}
            {lines.map(({ link: one, pairs, isOpen }) => {
              const { x, y } = pairs[0]!.middle;
              const wrong = isWrong(one) && fitText(one).says;
              const [many, single] = [tableOfSide(one.from), tableOfSide(one.to)];
              return (
                <ContextMenu key={one.key} label="Link" groups={ofLink(one)}>
                  <button
                    type="button"
                    className="dm-joint"
                    data-key={linkKeyOf(one).toLowerCase()}
                    data-wrong={!!wrong || undefined}
                    aria-current={isOpen || undefined}
                    aria-label={`${many} to ${single}: ${linkText(about, one)}${wrong ? `. ${wrong}` : ''}`}
                    style={{ left: x, top: y }}
                    onClick={() => press(linkKeyOf(one))}
                  >
                    {wrong ? <TriangleAlert size={14} /> : <Link size={12} />}
                  </button>
                </ContextMenu>
              );
            })}
          </div>
        </div>
      </ContextMenu>
      <FinderAt
        name="The same field elsewhere"
        at={linksFrom?.at ?? null}
        sections={sections}
        onClose={() => setLinksFrom(null)}
      />
      <FinderAt
        name="New field"
        at={newIn?.at ?? null}
        sections={
          newIn
            ? fieldSections(about.fieldsFor(newIn.table), (from) => doing.field(newIn.table, from))
            : []
        }
        onClose={() => setNewIn(null)}
      />
    </div>
  );
}

/** In place of the picture while there is no data. */
export function NoTables({
  editable = true,
  files,
  asksFile,
  onAsked,
}: Pick<PictureProps, 'editable' | 'files' | 'asksFile' | 'onAsked'>) {
  return (
    <div className="dm-model">
      <div className="dm-model-empty">
        <p>Your tables and the links between them show here.</p>
        {editable && (
          <AddData {...files} {...(asksFile && { asked: true })} {...(onAsked && { onAsked })} />
        )}
      </div>
    </div>
  );
}

const isOpenLink = (open: string | undefined, { from, to }: LinkIn) => {
  const own = open === undefined ? null : linkInKey(open);
  return !!own && linkKeyOf(own).toLowerCase() === linkKeyOf({ from, to }).toLowerCase();
};
const isWrong = (one: LinkIn) => !!one.fits && fitText(one).isWrong;

/** Whether a table stands alone, which a link can mend. */
const isLoose = (tables: TableIn[], links: LinkIn[]) => {
  const own = new Set(links.flatMap(({ from, to }) => [from, to].map(tableOfSide)));
  const all = new Set([...own].map((name) => name.toLowerCase()));
  return tables.some(({ name }) => !all.has(name.toLowerCase()));
};

/** From a field to the pointer, on the side where that is. */
const drawn = (from: Spot, to: Spot) => {
  const x = to.x > from.x + WIDTH / 2 ? from.x + WIDTH : from.x;
  return `M ${x} ${from.y} L ${to.x} ${to.y}`;
};

/** “many” and “one” beside the ends of the lines, once where several lines meet, and one under the other where both do. */
function ends(lines: { link: LinkIn; pairs: ReturnType<typeof lineBetween>[] }[]) {
  const all = lines.flatMap(({ link, pairs }) =>
    pairs.flatMap(({ ends: [from, to], middle }) => [
      { says: 'many', at: from, isLeft: from.x > middle.x },
      { says: link.both ? 'many' : 'one', at: to, isLeft: to.x > middle.x },
    ]),
  );
  const found = [
    ...new Map(all.map((one) => [`${one.says} ${one.at.x} ${one.at.y}`, one])).values(),
  ];
  const isAt = (at: Spot) => (one: (typeof found)[number]) =>
    one.says === 'one' && one.at.x === at.x && one.at.y === at.y;
  return found.map((one) =>
    one.says === 'many' && found.some(isAt(one.at))
      ? { ...one, at: { x: one.at.x, y: one.at.y + 16 } }
      : one,
  );
}
