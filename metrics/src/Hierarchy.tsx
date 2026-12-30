// The panel of a hierarchy: its name, and its levels from broad to fine. They are dragged into order, and a field of the
// list or of the picture can be dropped among them.
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from 'react';
import { ContextMenu, IconButton, PropertyGroup } from '@canvas/design';
import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2, X } from '@canvas/design/icons';
import { numberText } from '@dashboard-canvas/widgets';
import { FinderButton, alongList, entry, fieldSections } from './Choose.tsx';
import { FIELD_TYPE, FROM_PICTURE, type FromPicture } from './drags.ts';
import { doingWith } from './doing.ts';
import { splitField } from './formula.ts';
import { beginInKey, levelsName, moved, settled, withLevel } from './levels.ts';
import { columnKeyOf } from './links.ts';
import { Named } from './Line.tsx';
import { fieldKeyOf } from './Field.tsx';
import type { TablesProps } from './Tables.tsx';

const LEVEL = 'application/x-dashboard-level';
const named = (field: string) => splitField(field).field;

export function HierarchyPanel(props: TablesProps & { isFresh?: boolean; onClose: () => void }) {
  const { view, about, open, editable = true, isFresh = false, onEdit, onOpen, onClose } = props;
  const [problem, setProblem] = useState<string | null>(null);
  /** The place between two levels where it would go. */
  const [target, setTarget] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const now = about.levels.find(({ key }) => key === open);
  // Its key is its first level. While another one becomes that, it stays as it was, and so do the keys.
  const [last, setLast] = useState(now);
  if (now && now !== last) setLast(now);
  const own = now ?? last;
  const [had, setHad] = useState(open);
  if (had !== open) {
    setHad(open);
    setProblem(null);
  }
  /** The level that just moved. */
  const moving = useRef<string | null>(null);
  const begin = beginInKey(open);
  const fields = own?.fields ?? (begin ? [begin] : []);
  const doing = doingWith(about, view, onEdit, onOpen);
  const save = (next: string[], label = own?.label) =>
    setProblem(doing.levels({ fields: next, ...(label && { label }) }, own));
  const add = (dropped: string, at?: number) => {
    const field = settled(dropped, about.links);
    const why = about.whyNoLevel(field, fields);
    if (why) return setProblem(why);
    save(
      at === undefined
        ? withLevel(fields, field, (one) => about.countOf(one))
        : [...fields.slice(0, at), field, ...fields.slice(at)],
    );
  };
  /** The keys stay on the level that moved. */
  const move = (from: number, to: number) => {
    if (to < 0 || to > fields.length || to === from || to === from + 1) return;
    moving.current = fields[from]!;
    save(moved(fields, from, to));
  };
  const placeAt = (y: number) => {
    const rows = [...(list.current?.children ?? [])].map((row) => row.getBoundingClientRect());
    const at = rows.findIndex(({ top, height }) => y < top + height / 2);
    return at < 0 ? rows.length : at;
  };

  // The picture has its own way of dragging, since a line follows the pointer there.
  const latest = useRef(add);
  latest.current = add;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const now = box.current;
    if (!now || !editable) return;
    const take = (e: Event) => {
      const { field, y, isDropped } = (e as CustomEvent<FromPicture>).detail;
      if (isDropped && y !== null) latest.current(field, placeAt(y));
      setTarget(isDropped || y === null ? null : placeAt(y));
    };
    now.addEventListener(FROM_PICTURE, take);
    return () => now.removeEventListener(FROM_PICTURE, take);
  }, [editable, open]);

  const order = fields.join();
  useLayoutEffect(() => {
    const field = moving.current;
    moving.current = null;
    if (field)
      list.current?.querySelector<HTMLElement>(`[data-level="${CSS.escape(field)}"]`)?.focus();
  }, [order]);

  if (!fields.length) return <p className="dm-says">This hierarchy is not here any more.</p>;
  const takes = (e: DragEvent) =>
    editable && [LEVEL, FIELD_TYPE].some((type) => e.dataTransfer.types.includes(type));
  const drop = (e: DragEvent) => {
    setTarget(null);
    if (!takes(e)) return;
    e.preventDefault();
    const at = placeAt(e.clientY);
    const from = e.dataTransfer.getData(LEVEL);
    if (from) move(Number(from), at);
    else add(e.dataTransfer.getData(FIELD_TYPE), at);
  };
  const counts = fields.map((field) => about.countOf(field));
  const odd = fields.findIndex(
    (_, at) => at > 0 && counts[at] !== null && counts[at]! < (counts[at - 1] ?? 0),
  );
  return (
    <div
      ref={box}
      className="dm-metric"
      {...(editable && { 'data-takes-field': '' })}
      onDragOver={(e) => {
        if (!takes(e)) return;
        e.preventDefault();
        setTarget(placeAt(e.clientY));
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setTarget(null);
      }}
      onDrop={drop}
    >
      {own ? (
        <Named
          now={levelsName(own)}
          label="Name of the hierarchy"
          editable={editable}
          isFresh={isFresh}
          onName={(label) => save(fields, label)}
        />
      ) : (
        <p className="dm-says">
          Add what {named(fields[0]!)} opens into, or what it is a part of. Then it is saved.
        </p>
      )}
      <PropertyGroup label="Levels, from broad to fine">
        <ol ref={list} className="dm-levels" onKeyDown={alongList}>
          {fields.map((field, at) => {
            const worked = about.worked.some(
              (one) => one.field.toLowerCase() === field.toLowerCase(),
            );
            const count = counts[at] ?? null;
            const canRemove = editable && fields.length > 2;
            const remove = () => save(fields.filter((_, i) => i !== at));
            return (
              <li
                key={field}
                data-drop={
                  target === at
                    ? 'before'
                    : target === fields.length && at === fields.length - 1
                      ? 'after'
                      : undefined
                }
                draggable={editable && !!own}
                onDragStart={(e) => {
                  e.dataTransfer.setData(LEVEL, String(at));
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => setTarget(null)}
              >
                <ContextMenu
                  label={named(field)}
                  disabled={!editable || !own}
                  groups={[
                    [
                      entry('up', 'Move up', () => move(at, at - 1), {
                        icon: <ArrowUp size={16} />,
                        enabled: at > 0,
                      }),
                      entry('down', 'Move down', () => move(at, at + 2), {
                        icon: <ArrowDown size={16} />,
                        enabled: at < fields.length - 1,
                      }),
                    ],
                    [
                      entry(
                        'remove',
                        canRemove ? 'Remove this level' : 'Remove this level (it needs two)',
                        remove,
                        { icon: <X size={16} />, enabled: canRemove },
                      ),
                    ],
                  ]}
                >
                  <button
                    type="button"
                    className="dm-item"
                    data-level={field}
                    {...(editable &&
                      own && { 'aria-keyshortcuts': 'Shift+ArrowUp Shift+ArrowDown' })}
                    onClick={() => onOpen(worked ? fieldKeyOf(field) : columnKeyOf(field))}
                    onKeyDown={(e) => {
                      const by = { ArrowUp: -1, ArrowDown: 2 }[e.key];
                      if (!by || !e.shiftKey || !editable || !own) return;
                      e.preventDefault();
                      e.stopPropagation();
                      move(at, at + by);
                    }}
                  >
                    {editable && own && <GripVertical size={14} aria-hidden="true" />}
                    <span>{named(field)}</span>
                    {count !== null && (
                      <span className="dm-count">
                        {count === 1 ? '1 value' : `${numberText(count)} values`}
                      </span>
                    )}
                  </button>
                </ContextMenu>
                {canRemove && (
                  <IconButton size="sm" label={`Remove ${named(field)}`} onClick={remove}>
                    <X size={14} aria-hidden="true" />
                  </IconButton>
                )}
              </li>
            );
          })}
        </ol>
        {editable && (
          <FinderButton
            name="Add a level"
            sections={fieldSections(about.levelFields(fields), (field) => add(field))}
            trigger={
              <button type="button" className="dm-add">
                <Plus size={14} aria-hidden="true" />
                Add a level
              </button>
            }
          />
        )}
        {problem && (
          <p className="dm-problem" role="alert">
            {problem}
          </p>
        )}
        {odd > 0 && (
          <p className="dm-says">
            {named(fields[odd]!)} has fewer values than {named(fields[odd - 1]!)}, so it usually
            stands above it.
          </p>
        )}
      </PropertyGroup>
      {own && (
        <p className="dm-says">On a page, a second click on one of them opens the next level.</p>
      )}
      {editable && own && (
        <button
          type="button"
          className="dm-add"
          onClick={() =>
            void doing.edit([{ op: 'remove', key: own.key }]).then((done) => done && onClose())
          }
        >
          <Trash2 size={14} aria-hidden="true" />
          Delete
        </button>
      )}
    </div>
  );
}
