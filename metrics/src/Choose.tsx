// A word of a metric that opens its menu, and the menus of fields and metrics that several of them share.
import {
  createContext,
  useContext,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import { Popover } from 'radix-ui';
import { CommandDropdown, matching, type Command, type MenuEntry } from '@canvas/design';
import { Check } from '@canvas/design/icons';
import type { About } from './about.ts';
import { num, same, splitField, type Expr } from './formula.ts';
import { levelsName } from './levels.ts';
import { fieldsOf, firstOf, metricLabel, sortOfField } from './naming.ts';
import type { Sort } from './words.ts';

export const entry = (
  id: string,
  title: string,
  run: () => void,
  more: Partial<Command> = {},
): Command => ({ id, title, group: '', keys: '', enabled: true, run, ...more });

/** The groups of a menu, without the submenus that have nothing in them. */
export const menuOf = (groups: MenuEntry[][]): MenuEntry[][] =>
  groups.map((group) =>
    group.filter((one) => !('within' in one) || one.within.some((g) => g.length > 0)),
  );

export function Chip({
  name,
  text,
  groups,
  disabled,
}: {
  /** What it is, for a screen reader: "How it is taken together". */
  name: string;
  /** What is chosen now. */
  text: string;
  groups: MenuEntry[][];
  disabled?: boolean;
}) {
  return (
    <CommandDropdown
      label={name}
      align="start"
      disabled={disabled}
      groups={menuOf(groups)}
      trigger={
        <button type="button" className="dm-chip" aria-label={`${name}: ${text}`}>
          {text}
        </button>
      }
    />
  );
}

/** Up and Down go along what can be pressed or ticked in a list, and Home and End to its ends. */
export function alongList(e: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[e.key];
  if (step === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target instanceof HTMLInputElement && e.target.type === 'search' && !Number.isFinite(step))
    return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('input, button:enabled')];
  const at = all.indexOf(e.target as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  all[Math.max(0, Math.min(all.length - 1, at + step))]?.focus();
}

/** A list that is longer than this can be searched. */
export const LONG = 10;

export function Row({
  isOn,
  isOff,
  isFirst,
  onPress,
  children,
}: {
  isOn?: boolean;
  /** It is there to be seen, and cannot be chosen. */
  isOff?: boolean;
  /** The keys begin here. */
  isFirst?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="dc-menu-item"
      data-first={isFirst || undefined}
      data-disabled={isOff || undefined}
      disabled={isOff}
      aria-pressed={isOn}
      onClick={onPress}
    >
      <span className="dc-menu-check">{isOn && <Check size={14} aria-hidden="true" />}</span>
      <span className="dc-menu-label">{children}</span>
    </button>
  );
}

/** What was chosen runs once the panel has given the keys back, so that it can open the next one. */
const AfterClosing = createContext<RefObject<(() => void) | null>>({ current: null });

/** What opens under a word or a button. The keys begin at what is marked `data-first`. */
export function Panel({ name, children }: { name: string; children: ReactNode }) {
  const after = useRef<(() => void) | null>(null);
  return (
    <Popover.Portal>
      <Popover.Content
        className="dc-menu dm-panel"
        aria-label={name}
        align="start"
        sideOffset={4}
        collisionPadding={8}
        onOpenAutoFocus={(e) => {
          const first = (e.target as HTMLElement).querySelector<HTMLElement>('[data-first]');
          if (!first) return;
          e.preventDefault();
          first.focus();
        }}
        onCloseAutoFocus={() => {
          const run = after.current;
          after.current = null;
          if (run) setTimeout(run);
        }}
      >
        <AfterClosing value={after}>{children}</AfterClosing>
      </Popover.Content>
    </Popover.Portal>
  );
}

/** A word that opens a small panel instead, for what a menu cannot list. */
export function ChipPanel({
  name,
  text,
  isOpen,
  disabled,
  children,
}: {
  name: string;
  text: string;
  /** Nothing is chosen yet, so it opens by itself. */
  isOpen?: boolean;
  disabled?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(!!isOpen && !disabled);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className="dm-chip"
        aria-label={`${name}: ${text}`}
        data-open-end={isOpen || undefined}
        disabled={disabled}
      >
        {text}
      </Popover.Trigger>
      <Panel name={name}>{children(() => setOpen(false))}</Panel>
    </Popover.Root>
  );
}

/** Some of a list, under the name of their table. */
export interface Section {
  title?: string;
  items: Command[];
}

/** A list that grows with the data: found by typing, and by the name of its table too. */
export function Finder({
  name,
  sections,
  several,
  onDone,
}: {
  name: string;
  sections: Section[];
  /** It stays open, because more than one can be chosen. */
  several?: boolean;
  onDone: () => void;
}) {
  const after = useContext(AfterClosing);
  const [typed, setTyped] = useState('');
  const letters = typed.trim();
  const id = useId();
  const shown = sections
    .map(({ title, items }) => ({
      title,
      items: letters
        ? items.filter((one) => matching(one.title, letters, title ? [title] : []) > 0)
        : items,
    }))
    .filter(({ items }) => items.length > 0);
  const press = (one: Command) => {
    if (several) return one.run();
    after.current = one.run;
    onDone();
  };
  const first = shown.flatMap(({ items }) => items).find(({ enabled }) => enabled);
  const isLong = sections.reduce((n, { items }) => n + items.length, 0) > LONG;
  return (
    <div className="dm-list" onKeyDown={alongList}>
      {isLong && (
        <input
          type="search"
          className="dc-field"
          data-first
          aria-label={`Find: ${name}`}
          placeholder="Find"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || !letters || !first) return;
            e.preventDefault();
            press(first);
          }}
        />
      )}
      <div className="dm-choices">
        {shown.map(({ title, items }, at) => (
          <div
            key={title ?? at}
            role="group"
            {...(title ? { 'aria-labelledby': `${id}-${at}` } : { 'aria-label': name })}
          >
            {title && (
              <p id={`${id}-${at}`} className="dm-title">
                {title}
              </p>
            )}
            {items.map((one) => (
              <Row
                key={one.id}
                isOn={one.checked}
                isOff={!one.enabled}
                isFirst={!isLong && one === first}
                onPress={() => press(one)}
              >
                {one.title}
              </Row>
            ))}
          </div>
        ))}
        {!shown.length && <p className="dm-says">Nothing found.</p>}
      </div>
    </div>
  );
}

/** A word that is chosen from such a list. */
export function ChipFinder({
  sections,
  several,
  ...chip
}: {
  name: string;
  text: string;
  isOpen?: boolean;
  disabled?: boolean;
  sections: Section[];
  several?: boolean;
}) {
  return (
    <ChipPanel {...chip}>
      {(close) => <Finder name={chip.name} sections={sections} several={several} onDone={close} />}
    </ChipPanel>
  );
}

/** A button that opens such a list, with room for more at its foot. */
export function FinderButton({
  name,
  trigger,
  sections,
  foot,
}: {
  name: string;
  trigger: ReactElement;
  sections: Section[];
  foot?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Panel name={name}>
        <Finder name={name} sections={sections} onDone={() => setOpen(false)} />
        {foot && (
          <>
            <hr className="dc-menu-separator" />
            {foot}
          </>
        )}
      </Panel>
    </Popover.Root>
  );
}

/** Such a list where a menu was, or where the page was pressed. */
export function FinderAt({
  name,
  at,
  sections,
  onClose,
}: {
  name: string;
  /** Where it opens. Without it, it is closed. */
  at: DOMRect | null;
  sections: Section[];
  onClose: () => void;
}) {
  const spot = useRef({ getBoundingClientRect: () => new DOMRect() });
  if (at) spot.current = { getBoundingClientRect: () => at };
  return (
    <Popover.Root open={!!at} onOpenChange={(open) => !open && onClose()}>
      <Popover.Anchor virtualRef={spot} />
      <Panel name={name}>
        <Finder name={name} sections={sections} onDone={onClose} />
      </Panel>
    </Popover.Root>
  );
}

/** An entry of a `MenuThenFinder` that goes on with a list. */
export type Ask = (id: string, title: string, sections: Section[]) => Command[];

/** A menu whose entries can go on with a list, which opens in its place. */
export function MenuThenFinder({
  name,
  trigger,
  groups,
}: {
  name: string;
  trigger: ReactElement;
  groups: (ask: Ask) => MenuEntry[][];
}) {
  // The list is kept while it closes.
  const [asked, setAsked] = useState<{ id: string; title: string } | null>(null);
  const [open, setOpen] = useState(false);
  const lists = new Map<string, Section[]>();
  const ask: Ask = (id, title, sections) => {
    if (!sections.some(({ items }) => items.length > 0)) return [];
    lists.set(id, sections);
    return [
      entry(id, `${title}…`, () => {
        setAsked({ id, title });
        setOpen(true);
      }),
    ];
  };
  const entries = menuOf(groups(ask));
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        <span className="dm-anchor">
          <CommandDropdown align="start" label={name} groups={entries} trigger={trigger} />
        </span>
      </Popover.Anchor>
      {asked && (
        <Panel name={asked.title}>
          <Finder
            name={asked.title}
            sections={lists.get(asked.id) ?? []}
            onDone={() => setOpen(false)}
          />
        </Panel>
      )}
    </Popover.Root>
  );
}

/** Fields in a list, by their table. */
export function fieldSections(
  fields: string[],
  onPick: (field: string) => void,
  { now, rows }: { now?: readonly string[]; rows?: (table: string) => Command[] } = {},
): Section[] {
  const tables = [...new Set(fields.map((field) => splitField(field).table))];
  return tables.map((table) => ({
    title: table,
    items: [
      ...(rows?.(table) ?? []),
      ...fields
        .filter((field) => splitField(field).table === table)
        .map((field) =>
          entry(`field ${field}`, splitField(field).field, () => onPick(field), {
            ...(now && { checked: now.includes(field) }),
          }),
        ),
    ],
  }));
}

/** The metrics that can stand in one. */
export const metricSection = (
  about: About,
  self: string,
  onPick: (x: Expr) => void,
  now?: Expr,
): Section => ({
  title: 'Metrics',
  items: about
    .others(self)
    .map(({ name, label }) =>
      entry(
        `metric ${name}`,
        metricLabel({ name, ...(label && { label }) }),
        () => onPick({ name }),
        now ? { checked: same(now, { name }) } : {},
      ),
    ),
});

/** What a number can be taken from: a metric, a field of a table, or a number of its own. */
export function numberSections(
  about: About,
  self: string,
  onPick: (x: Expr) => void,
  now?: Expr,
  { alone }: { alone?: boolean } = {},
): Section[] {
  const checked = (x: Expr) => (now ? { checked: same(now, x) } : {});
  const { tables } = about.known;
  const rows = (table: string): Command[] => {
    const x = firstOf({ rows: table }, tables);
    return [entry(`rows ${table}`, 'Count of rows', () => onPick(x), checked(x))];
  };
  return [
    { items: alone ? [] : [entry('number', 'A number', () => onPick(num('')))] },
    metricSection(about, self, onPick, now),
    {
      title: 'Inputs',
      items: (about.known.inputs ?? []).map(({ name, label }) =>
        entry(`input ${name}`, label, () => onPick({ name }), checked({ name })),
      ),
    },
    ...fieldSections(
      tables.flatMap((table) => tableFields(about, table.name)),
      (field) => onPick(firstOf({ field }, tables)),
      { rows },
    ),
  ];
}

/** What can go on the page, by its name in the model. */
export type Placeable =
  | { metric: string }
  | { field: string }
  | { input: string }
  /** By the key of its line. */
  | { hierarchy: string }
  /** All scenarios: side by side, or to choose one of. */
  | { scenarios: 'compare' | 'choose' };

/** Everything that can go on the page, for the list behind Insert. */
export const placeSections = (about: About, onPlace: (one: Placeable) => void): Section[] => [
  {
    title: 'Metrics',
    items: about.known.metrics.map((metric) =>
      entry(`metric ${metric.name}`, metricLabel(metric), () => onPlace({ metric: metric.name })),
    ),
  },
  {
    title: 'What if',
    items: [
      ...about.whatIf.inputs.map(({ name, label }) =>
        entry(`input ${name}`, label, () => onPlace({ input: name })),
      ),
      ...(about.whatIf.scenarios.length
        ? [
            entry('scenarios compare', 'Scenarios side by side', () =>
              onPlace({ scenarios: 'compare' }),
            ),
            entry('scenarios choose', 'Choice of a scenario', () =>
              onPlace({ scenarios: 'choose' }),
            ),
          ]
        : []),
    ],
  },
  {
    title: 'Hierarchies',
    items: about.levels.map((one) =>
      entry(`hierarchy ${one.key}`, levelsName(one), () => onPlace({ hierarchy: one.key })),
    ),
  },
  ...fieldSections(fieldsOf(about.known.tables), (field) => onPlace({ field })),
];

const tableFields = (about: About, name: string): string[] =>
  about.fields({ aggregate: { what: 'count', of: { name } } }).filter((field) => {
    const { table } = splitField(field);
    return table === name;
  });

/** The fields that each row has: those of its table and of the tables it is linked to. */
export const rowFields = (about: About, table: string, sorts?: Sort[]): string[] =>
  about
    .fields({ aggregate: { what: 'count', of: { name: table } } })
    .filter((field) => splitField(field).table !== 'Calendar')
    .filter((field) => !sorts || sorts.includes(sortOfField(field, about.known.tables)));
