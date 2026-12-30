// What there is to build with, for the left side under the pages: the metrics, and the fields of the tables. Each can
// be dragged onto the page, opened, or made into a metric.
import { useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { CommandDropdown, ContextMenu, IconButton, Tooltip, type Command } from '@canvas/design';
import {
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  MessageSquareWarning,
  Plus,
  Lightbulb,
  ListTree,
  Sigma,
  SlidersHorizontal,
  Table as TableSign,
  Trash2,
  TriangleAlert,
  Workflow,
} from '@canvas/design/icons';
import type { ModelEdit, ModelView } from '@canvas/design/model';
import type { About } from './about.ts';
import { FinderButton, entry, fieldSections, numberSections } from './Choose.tsx';
import {
  freeScenario,
  inputKeyOf,
  newInput,
  scenarioKeyOf,
  scenarioLine,
  type Scenario,
} from './whatif.ts';
import { doingWith } from './doing.ts';
import { FIELD_TYPE } from './drags.ts';
import { levelsName } from './levels.ts';
import { columnKeyOf } from './links.ts';
import { joinField, splitField, type Expr, type Metric } from './formula.ts';
import { fieldKeyOf } from './Field.tsx';
import { keyOf, type UsedOn } from './Metric.tsx';
import { Combine } from './Combine.tsx';
import { firstOf, freeName, metricLabel } from './naming.ts';
import { KIND_SIGNS, sortOfKind } from './words.ts';

/** What was dragged out of the list, by its name in the model. */
export type Dragged =
  { metric: string } | { field: string } | { input: string } | { hierarchy: string };

const TYPES = {
  metric: 'application/x-dashboard-metric',
  field: FIELD_TYPE,
  hierarchy: 'application/x-dashboard-hierarchy',
  input: 'application/x-dashboard-input',
} as const;

/** For whatever takes a drop. The browser says what is dragged only then, and before that only its type. */
export function draggedIn(data: DataTransfer): Dragged | null {
  const metric = data.getData(TYPES.metric);
  if (metric) return { metric };
  const input = data.getData(TYPES.input);
  if (input) return { input };
  const hierarchy = data.getData(TYPES.hierarchy);
  if (hierarchy) return { hierarchy };
  const field = data.getData(TYPES.field);
  return field ? { field } : null;
}

/** Which of them is over the page now, or null for anything else. */
export const isDragged = (data: DataTransfer): keyof typeof TYPES | null =>
  (Object.keys(TYPES) as (keyof typeof TYPES)[]).find((one) => data.types.includes(TYPES[one])) ??
  null;

const IN_MODEL = 'Open in the data model';
const SIGN = <TableSign size={16} />;

export interface DataListProps {
  view: ModelView;
  about: About;
  /** The key of the metric or the worked out field that is open. */
  open?: string;
  editable?: boolean;
  /** `isFresh` where it was just made, so that its name is the first thing to change. */
  onOpen: (key: string, isFresh?: boolean) => void;
  onEdit: (edits: ModelEdit[]) => void | Promise<unknown>;
  /** Puts one on the page, as a drop does. Without it, the menus do not offer it. */
  onPlace?: (one: Dragged) => void;
  /** The widgets that show a metric. While there are some, it cannot be deleted. */
  usedOn?: UsedOn;
  /** Commenting on a metric and asking the AI about it, from the frame. */
  talk?: (metric: Metric) => Command[];
  /**
   * Beside a page the list is for finding things and placing them: a press puts one on the page. `onOpen` then goes to
   * where it can be changed, and nothing is made or changed in the list itself.
   */
  isForPage?: boolean;
  /** Opens what is about all of the data, where its questions are. */
  onData?: () => void;
}

export function DataList({
  view,
  about,
  open,
  editable = true,
  onOpen,
  onEdit,
  onPlace,
  usedOn,
  talk,
  isForPage = false,
  onData,
}: DataListProps) {
  const { known } = about;
  const canMake = editable && !isForPage;
  const doing = doingWith(about, view, onEdit, onOpen);
  const { edit, metric: make, field: makeField, hierarchy } = doing;
  const deleteField = (field: string) => {
    const uses = about.usesOf(field);
    const why = uses.metrics.length
      ? 'a metric uses it'
      : uses.fields.length
        ? 'another field uses it'
        : uses.levels.length
          ? 'a hierarchy uses it'
          : null;
    return entry(
      'delete',
      why ? `Delete (${why})` : 'Delete',
      () => void edit([{ op: 'remove', key: fieldKeyOf(field) }]),
      { icon: <Trash2 size={16} />, enabled: editable && !why },
    );
  };
  const { inputs, scenarios } = about.whatIf;
  const makeInput = () => {
    let label = 'Change';
    for (let n = 2; inputs.some((one) => one.label === label); n += 1) label = `Change ${n}`;
    const input = newInput(freeName(label, known), label);
    void edit([{ op: 'add', line: { input } as never }]).then(
      (done) => done && onOpen(inputKeyOf(input.name), true),
    );
  };
  const makeScenario = (set: Scenario['set'] = {}) => {
    const name = freeScenario(scenarios.map((one) => one.name));
    const line = { scenario: scenarioLine({ name, set }, inputs) } as never;
    void edit([{ op: 'add', line }]).then((done) => done && onOpen(scenarioKeyOf(name), true));
  };
  const deleteInput = (name: string) => {
    const why = about.movedBy(name).length
      ? 'a metric uses it'
      : scenarios.some(({ set }) => name in set)
        ? 'a scenario uses it'
        : usedOn?.(name).length && 'a widget sets it';
    return entry(
      'delete',
      why ? `Delete (${why})` : 'Delete',
      () => void edit([{ op: 'remove', key: inputKeyOf(name) }]),
      { icon: <Trash2 size={16} />, enabled: editable && !why },
    );
  };
  // The two that are being combined.
  const [pair, setPair] = useState<{ first?: Expr; second?: Expr } | null>(null);
  const place = (one: Dragged, key?: string) => [
    ...(onPlace
      ? [entry('place', 'Add to the page', () => onPlace(one), { icon: <Plus size={16} /> })]
      : []),
    ...(isForPage && key ? [entry('open', IN_MODEL, () => onOpen(key), { icon: SIGN })] : []),
  ];
  /** Beside a page a press places it, where that can be done. */
  const pressOf = (one: Dragged, key: string) =>
    isForPage && onPlace ? () => onPlace(one) : () => onOpen(key);
  const beside = (name: string, key: string) =>
    isForPage && (
      <IconButton
        size="sm"
        className="dm-goes"
        label={`Open ${name} in the data model`}
        tabIndex={-1}
        onClick={() => onOpen(key)}
      >
        <TableSign size={14} aria-hidden="true" />
      </IconButton>
    );
  const groupsOf = (metric: Metric) => {
    const uses = about.usedBy(metric.name).length
      ? 'other metrics use it'
      : usedOn?.(metric.name).length && 'widgets show it';
    const own = place({ metric: metric.name }, keyOf(metric.name));
    if (isForPage) return [own, talk?.(metric) ?? []];
    return [
      own,
      [
        entry('combine', 'Combine with…', () => setPair({ first: { name: metric.name } }), {
          icon: <Workflow size={16} />,
          enabled: editable,
        }),
        entry('duplicate', 'Duplicate', () => make(metric.is), {
          icon: <CopyPlus size={16} />,
          enabled: editable,
        }),
      ],
      talk?.(metric) ?? [],
      [
        entry(
          'delete',
          uses ? `Delete (${uses})` : 'Delete',
          () => void edit([{ op: 'remove', key: keyOf(metric.name) }]),
          {
            icon: <Trash2 size={16} />,
            enabled: editable && !uses,
          },
        ),
      ],
    ];
  };
  const marks = new Set(view.lines.filter((line) => line.verified).map((line) => line.key));
  const first = known.metrics.find((one) => keyOf(one.name) === open) ?? known.metrics[0];

  return (
    <nav className="dm-data" aria-label="Metrics and fields">
      <Section
        title="Metrics"
        add={
          canMake && (
            <Combine
              about={about}
              {...pair}
              open={!!pair}
              onOpenChange={(open) => setPair(open ? {} : null)}
              onMake={make}
            >
              <span className="dm-anchor">
                <FinderButton
                  name="New metric"
                  sections={[
                    {
                      items: known.metrics.length
                        ? [entry('combine', 'Combine two metrics…', () => setPair({}))]
                        : [],
                    },
                    // An input by itself is no metric.
                    ...numberSections(about, '', make, undefined, { alone: true }).filter(
                      ({ title }) => title !== 'Inputs',
                    ),
                  ]}
                  trigger={
                    <IconButton size="sm" label="New metric">
                      <Plus size={14} aria-hidden="true" />
                    </IconButton>
                  }
                />
              </span>
            </Combine>
          )
        }
      >
        {known.metrics.map((metric) => {
          const key = keyOf(metric.name);
          return (
            <li key={key}>
              <ContextMenu label={metricLabel(metric)} groups={groupsOf(metric)}>
                <Item
                  drag={['metric', metric.name]}
                  isOpen={key === open}
                  isFirst={metric === first}
                  onPress={pressOf({ metric: metric.name }, key)}
                  {...(canMake && {
                    onMetric: (name: string) =>
                      setPair({ first: { name }, second: { name: metric.name } }),
                  })}
                >
                  <span>{metricLabel(metric)}</span>
                  {marks.has(key) && <CheckCheck size={14} aria-label="Verified" />}
                </Item>
              </ContextMenu>
              {beside(metricLabel(metric), key)}
            </li>
          );
        })}
        {!known.metrics.length && (
          <li className="dm-says">
            {isForPage
              ? 'The metrics of the data model show here.'
              : 'Press + to make the first one.'}
          </li>
        )}
      </Section>
      {known.tables.length > 0 && (canMake || inputs.length + scenarios.length > 0) && (
        <Section
          title="What if"
          add={
            canMake && (
              <span className="dm-anchor">
                <CommandDropdown
                  align="end"
                  label="New input or scenario"
                  tip="New input or scenario"
                  groups={[
                    [
                      entry('input', 'New input', makeInput, {
                        icon: <SlidersHorizontal size={16} />,
                      }),
                      entry('scenario', 'New scenario', () => makeScenario(), {
                        icon: <Lightbulb size={16} />,
                        enabled: inputs.length > 0,
                      }),
                    ],
                  ]}
                  trigger={
                    <button
                      type="button"
                      className="dc-icon-button dc-icon-button-sm"
                      aria-label="New input or scenario"
                    >
                      <Plus size={14} aria-hidden="true" />
                    </button>
                  }
                />
              </span>
            )
          }
        >
          {inputs.map(({ name, label }) => {
            const key = inputKeyOf(name);
            return (
              <li key={key}>
                <ContextMenu
                  label={label}
                  groups={[place({ input: name }, key), isForPage ? [] : [deleteInput(name)]]}
                >
                  <Item
                    drag={['input', name]}
                    isOpen={key === open}
                    isFirst={name === inputs[0]!.name}
                    onPress={pressOf({ input: name }, key)}
                  >
                    <SlidersHorizontal size={14} aria-hidden="true" />
                    <span>{label}</span>
                  </Item>
                </ContextMenu>
                {beside(label, key)}
              </li>
            );
          })}
          {scenarios.map(({ name, set }) => {
            const key = scenarioKeyOf(name);
            return (
              <li key={key}>
                <ContextMenu
                  label={name}
                  disabled={isForPage}
                  groups={[
                    [
                      entry('duplicate', 'Duplicate', () => makeScenario(set), {
                        icon: <CopyPlus size={16} />,
                        enabled: editable,
                      }),
                      entry('delete', 'Delete', () => void edit([{ op: 'remove', key }]), {
                        icon: <Trash2 size={16} />,
                        enabled: editable,
                      }),
                    ],
                  ]}
                >
                  <button
                    type="button"
                    className="dm-item"
                    tabIndex={-1}
                    aria-current={key === open || undefined}
                    onClick={() => onOpen(key)}
                  >
                    <Lightbulb size={14} aria-hidden="true" />
                    <span>{name}</span>
                  </button>
                </ContextMenu>
              </li>
            );
          })}
          {canMake && !inputs.length && <li className="dm-says">Press + for a number to move.</li>}
        </Section>
      )}
      {known.tables.length > 0 && (canMake || about.levels.length > 0) && (
        <Section
          title="Hierarchies"
          add={
            canMake && (
              <FinderButton
                name="New hierarchy"
                sections={fieldSections(about.levelFields([]), hierarchy)}
                trigger={
                  <IconButton size="sm" label="New hierarchy">
                    <Plus size={14} aria-hidden="true" />
                  </IconButton>
                }
              />
            )
          }
        >
          {about.levels.map((one, at) => {
            const name = levelsName(one);
            return (
              <li key={one.key}>
                <ContextMenu
                  label={name}
                  groups={[
                    place({ hierarchy: one.key }, one.key),
                    isForPage
                      ? []
                      : [
                          entry(
                            'delete',
                            'Delete',
                            () => void edit([{ op: 'remove', key: one.key }]),
                            {
                              icon: <Trash2 size={16} />,
                              enabled: editable,
                            },
                          ),
                        ],
                  ]}
                >
                  <Item
                    drag={['hierarchy', one.key]}
                    isOpen={one.key === open}
                    isFirst={at === 0}
                    onPress={pressOf({ hierarchy: one.key }, one.key)}
                  >
                    <ListTree size={14} aria-hidden="true" />
                    <span>{name}</span>
                  </Item>
                </ContextMenu>
                {beside(name, one.key)}
              </li>
            );
          })}
          {!about.levels.length && <li className="dm-says">Press + to put fields in order.</li>}
        </Section>
      )}
      <Section title="Fields">
        {onData && about.doubts.length > 0 && (
          <li>
            <button type="button" className="dm-item dm-asks" onClick={onData}>
              <MessageSquareWarning size={14} aria-hidden="true" />
              <span>
                {about.doubts.length === 1
                  ? '1 field has a question'
                  : `${about.doubts.length} fields have a question`}
              </span>
            </button>
          </li>
        )}
        {known.tables.map((table, at) => (
          <Table key={table.name} name={table.name} isOpen={at === 0}>
            {table.columns.map((column) => {
              const field = joinField(table.name, column.name);
              const [sign, kind] = KIND_SIGNS[sortOfKind(column.kind)];
              const makeOne = entry(
                'make',
                'New metric',
                () => make(firstOf({ field }, known.tables)),
                { icon: <Sigma size={16} />, enabled: editable },
              );
              const newField = entry(
                'field',
                'New field from this',
                () => makeField(table.name, field),
                { icon: <TableSign size={16} />, enabled: editable },
              );
              const newHierarchy =
                sortOfKind(column.kind) === 'date'
                  ? []
                  : [
                      entry('hierarchy', 'Hierarchy from this', () => hierarchy(field), {
                        icon: <ListTree size={16} />,
                        enabled: editable,
                      }),
                    ];
              const own = column.isWorkedOut ? fieldKeyOf(field) : columnKeyOf(field);
              // What it holds comes first.
              const press = column.doubt ? () => onOpen(own) : pressOf({ field }, own);
              return (
                <li key={field}>
                  <ContextMenu
                    label={column.name}
                    groups={[
                      place({ field }, own),
                      isForPage ? [] : [makeOne, newField, ...newHierarchy],
                      column.isWorkedOut && !isForPage ? [deleteField(field)] : [],
                    ]}
                  >
                    <Item
                      drag={['field', field]}
                      isOpen={own === open}
                      isFirst={false}
                      onPress={press}
                    >
                      {column.doubt ? (
                        <span className="dm-kind" role="img" aria-label="Has a question">
                          ?
                        </span>
                      ) : (
                        <span className="dm-kind" role="img" aria-label={kind}>
                          {sign}
                        </span>
                      )}
                      <span>{column.name}</span>
                      {column.isWorkedOut && <WorkedOut />}
                    </Item>
                  </ContextMenu>
                  {beside(column.name, own)}
                </li>
              );
            })}
            {about.worked.flatMap(({ field, problem }) => {
              const own = splitField(field);
              return problem && own.table.toLowerCase() === table.name.toLowerCase()
                ? [
                    <li key={`wrong ${field}`}>
                      <Tooltip content={problem}>
                        <button
                          type="button"
                          className="dm-item"
                          aria-current={fieldKeyOf(field) === open || undefined}
                          onClick={() => onOpen(fieldKeyOf(field))}
                        >
                          <span
                            className="dm-kind dm-wrong"
                            role="img"
                            aria-label="Cannot be worked out"
                          >
                            <TriangleAlert size={14} aria-hidden="true" />
                          </span>
                          <span>{own.field}</span>
                        </button>
                      </Tooltip>
                    </li>,
                  ]
                : [];
            })}
            {canMake && (
              <li>
                <FinderButton
                  name="New field"
                  sections={fieldSections(about.fieldsFor(table.name), (from) =>
                    makeField(table.name, from),
                  )}
                  trigger={
                    <button type="button" className="dm-item">
                      <span className="dm-kind">
                        <Plus size={14} aria-hidden="true" />
                      </span>
                      <span>New field</span>
                    </button>
                  }
                />
              </li>
            )}
          </Table>
        ))}
        {!known.tables.length && <li className="dm-says">The data you add shows here.</li>}
      </Section>
    </nav>
  );
}

/** The sign of a field that the model works out from others. */
export const WorkedOut = () => (
  <span className="dm-kind" role="img" aria-label="Worked out">
    =
  </span>
);

/** Whoever folds a part of the list away finds it like that again. */
function useFolded(title: string): [boolean, (folded: boolean) => void] {
  const key = `dashboard-canvas folded ${title}`;
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem(key) === 'yes';
    } catch {
      return false;
    }
  });
  return [
    folded,
    (next) => {
      setFolded(next);
      try {
        if (next) localStorage.setItem(key, 'yes');
        else localStorage.removeItem(key);
      } catch {
        // It is only remembered until the page closes.
      }
    },
  ];
}

function Section({
  title,
  add,
  children,
}: {
  title: string;
  add?: ReactNode;
  children: ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  const [folded, setFolded] = useFolded(title);
  const go = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const all = [...list.current!.querySelectorAll<HTMLElement>('button.dm-item')];
    const at = all.indexOf(e.target as HTMLElement);
    const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: all.length - 1 }[e.key];
    if (at < 0 || to === undefined || !all[to]) return;
    e.preventDefault();
    all[to].focus();
  };
  return (
    <section aria-label={title}>
      <header>
        <h2>
          <button type="button" aria-expanded={!folded} onClick={() => setFolded(!folded)}>
            {folded ? (
              <ChevronRight size={14} aria-hidden="true" />
            ) : (
              <ChevronDown size={14} aria-hidden="true" />
            )}
            {title}
          </button>
        </h2>
        {add}
      </header>
      {!folded && (
        <ul ref={list} onKeyDown={go}>
          {children}
        </ul>
      )}
    </section>
  );
}

/** The fields of one table, folded away until somebody needs them. */
function Table({ name, isOpen, children }: { name: string; isOpen: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(isOpen);
  return (
    <li>
      <button type="button" className="dm-item" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? (
          <ChevronDown size={14} aria-hidden="true" />
        ) : (
          <ChevronRight size={14} aria-hidden="true" />
        )}
        <span>{name}</span>
      </button>
      {open && <ul>{children}</ul>}
    </li>
  );
}

function Item({
  drag: [kind, name],
  isOpen,
  isFirst,
  onPress,
  onMetric,
  children,
  ...rest
}: {
  drag: [keyof typeof TYPES, string];
  isOpen?: boolean;
  isFirst: boolean;
  onPress?: () => void;
  /** Another metric was let go over it. */
  onMetric?: (name: string) => void;
  children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  const takes = (e: DragEvent) => !!onMetric && isDragged(e.dataTransfer) === 'metric';
  return (
    <button
      // What the right-click menu around it adds.
      {...rest}
      type="button"
      className="dm-item"
      aria-current={isOpen || undefined}
      tabIndex={kind === 'field' || isFirst ? 0 : -1}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(TYPES[kind], name);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      data-over={over || undefined}
      onDragOver={(e) => {
        if (!takes(e)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const one = takes(e) && draggedIn(e.dataTransfer);
        if (!one || !('metric' in one) || one.metric === name) return;
        e.preventDefault();
        onMetric!(one.metric);
      }}
      onClick={onPress}
    >
      {children}
    </button>
  );
}
