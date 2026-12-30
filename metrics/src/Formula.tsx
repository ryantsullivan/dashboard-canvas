// A formula in words: what it begins with, and one line for each step that changes it. Every word opens a menu.
import type { ReactNode } from 'react';
import { IconButton, type Command, type MenuEntry } from '@canvas/design';
import { Plus, X } from '@canvas/design/icons';
import { useHere } from './about.ts';
import {
  Chip,
  ChipFinder,
  ChipPanel,
  MenuThenFinder,
  entry,
  fieldSections,
  metricSection,
  numberSections,
  rowFields,
  type Ask,
  type Section,
} from './Choose.tsx';
import {
  HOLE,
  after,
  averagePer,
  formulaOf,
  isCondition,
  isLiteral,
  isPerEach,
  num,
  same,
  splitField,
  stepsOf,
  type Aggregate,
  type Earlier,
  type Expr,
  type Scope,
  type Step,
  type Unit,
  type What,
  type Whole,
  type Window,
} from './formula.ts';
import { bandsOf, formulaOfBands, halfway } from './bands.ts';
import { Conditions, firstCondition } from './Conditions.tsx';
import { Groups } from './Groups.tsx';
import { kindOf, labelOf, metricLabel, namedOf, sortOf, sortOfField } from './naming.ts';
import { NumberPanel, ValueChip } from './Values.tsx';
import {
  SUMS,
  UNITS,
  WHATS,
  earlierText,
  unitName,
  upper,
  whatName,
  windowText,
  type Sort,
} from './words.ts';

/** Inside a sum: the formula is worked out for each row, from its fields. */
export interface Rows {
  fields: string[];
  /** It is a field, which can hold words too. */
  words?: boolean;
}

const YEAR_AGO: Earlier = { ago: { n: 1, unit: 'year' } };

export function Formula({
  is,
  name,
  rows,
  whole,
  onChange,
}: {
  is: Expr;
  /** What it is, for a screen reader: "Divided by". */
  name: string;
  rows?: Rows;
  /** It is the metric itself, so its button to add has words. */
  whole?: boolean;
  onChange: (is: Expr) => void;
}) {
  const { editable, about } = useHere();
  const { base, steps } = stepsOf(is);
  const set = (next: Partial<{ base: Expr; steps: Step[] }>) =>
    onChange(formulaOf({ base, steps, ...next }));
  /** The formula up to a step, which says what that step can choose from. */
  const upTo = (at: number) => formulaOf({ base, steps: steps.slice(0, at) });
  const add = editable && !('hole' in base) && (
    <Add
      is={is}
      name={whole ? undefined : `Change ${labelOf(is, about.known)}`}
      rows={rows}
      onChange={onChange}
    />
  );
  return (
    <div className="dm-formula" data-inside={!whole || undefined}>
      <div className="dm-line">
        <Base base={base} name={name} rows={rows} onChange={(next) => set({ base: next })} />
        {!whole && !steps.length && add}
      </div>
      {steps.map((step, at) => (
        <div key={at} className="dm-line" data-step={step.do}>
          <OneStep
            step={step}
            of={upTo(at)}
            rows={rows}
            onChange={(next) =>
              set({ steps: next ? steps.with(at, next) : steps.filter((_, i) => i !== at) })
            }
          />
          {editable && (
            <IconButton
              size="sm"
              className="dm-remove"
              label="Remove this step"
              onClick={() => set({ steps: steps.filter((_, i) => i !== at) })}
            >
              <X size={14} aria-hidden="true" />
            </IconButton>
          )}
          {!whole && at === steps.length - 1 && add}
        </div>
      ))}
      {whole && add}
    </div>
  );
}

/** What a number inside a row can be taken from. */
const rowSections =
  (rows: Rows, sorts: Sort[] | null, sortOf: (field: string) => Sort) =>
  (onPick: (x: Expr) => void, now?: Expr): Section[] => [
    {
      items: [
        entry('number', 'A number', () => onPick(num(''))),
        ...(rows.words && !sorts ? [entry('text', 'A word', () => onPick({ text: 'Other' }))] : []),
      ],
    },
    ...fieldSections(
      rows.fields.filter((field) => !sorts || sorts.includes(sortOf(field))),
      (field) => onPick({ field }),
      now ? { now: 'field' in now ? [now.field] : [] } : {},
    ),
  ];

function useNumbers(rows: Rows | undefined, sorts: Sort[] | null = ['number']) {
  const { about, self } = useHere();
  return rows
    ? rowSections(rows, sorts, (field) => sortOfField(field, about.known.tables))
    : (onPick: (x: Expr) => void, now?: Expr) => numberSections(about, self, onPick, now);
}

/** What a formula begins with. */
function Base({
  base,
  name,
  rows,
  onChange,
}: {
  base: Expr;
  name: string;
  rows?: Rows;
  onChange: (base: Expr) => void;
}) {
  const { about, editable } = useHere();
  const entries = useNumbers(rows, null);
  if ('aggregate' in base)
    return isPerEach(base.aggregate) ? (
      <PerEach of={base.aggregate} onChange={onChange} />
    ) : (
      <Together of={base.aggregate} onChange={onChange} />
    );
  const bands = rows?.words && bandsOf(base);
  if (bands) return <Groups bands={bands} rows={rows} onChange={onChange} />;
  if ('call' in base) {
    const [is, then, other] = base.call[1] as [Expr, Expr, Expr?];
    const set = (next: Expr[]) => onChange({ call: ['if', next] });
    return (
      <div className="dm-if" role="group" aria-label="If">
        <span className="dm-word">If</span>
        <Conditions
          is={is}
          lefts={rows ? { fields: rows.fields } : {}}
          onChange={(next) =>
            next ? set([next, then, ...(other ? [other] : [])]) : onChange(then)
          }
        />
        <span className="dm-word">Then</span>
        <Formula
          is={then}
          name="Then"
          rows={rows}
          onChange={(x) => set([is, x, ...(other ? [other] : [])])}
        />
        <span className="dm-word">Otherwise</span>
        {other ? (
          <Formula is={other} name="Otherwise" rows={rows} onChange={(x) => set([is, then, x])} />
        ) : (
          <ChipFinder
            name="Otherwise"
            text="Nothing"
            disabled={!editable}
            sections={entries((x) => set([is, then, x]))}
          />
        )}
      </div>
    );
  }
  if (isCondition(base))
    return (
      <Conditions
        is={base}
        lefts={rows ? { fields: rows.fields } : {}}
        onChange={(next) => next && onChange(next)}
      />
    );
  if ('number' in base)
    return (
      <span className="dm-words">
        <ChipPanel
          name={name}
          text={base.number || 'Choose'}
          isOpen={!base.number}
          disabled={!editable}
        >
          {(close) => (
            <NumberPanel
              name={name}
              value={base.number}
              onPick={(value) => onChange(num(value))}
              onDone={close}
            />
          )}
        </ChipPanel>
      </span>
    );
  if (isLiteral(base))
    return (
      <ValueChip
        name={name}
        left={HOLE}
        sort={sortOf(base, about.known)}
        picked={[base]}
        as="one"
        onPick={([x]) => onChange(x!)}
      />
    );
  const metric = 'name' in base ? namedOf(base.name, about.known) : undefined;
  const text =
    'hole' in base
      ? 'Choose'
      : 'field' in base
        ? splitField(base.field).field
        : 'name' in base
          ? metricLabel(metric ?? { name: base.name })
          : labelOf(base, about.known);
  return (
    <ChipFinder
      name={name}
      text={text}
      isOpen={'hole' in base}
      disabled={!editable}
      sections={entries(onChange, base)}
    />
  );
}

/** A field and how its rows are taken together. */
function Together({ of: own, onChange }: { of: Aggregate; onChange: (x: Expr) => void }) {
  const { about, self, editable } = useHere();
  const { what, of, part, by = [], where } = own;
  const set = (next: Partial<Aggregate>) => {
    const all = { ...own, ...next };
    // Only some of the words take these.
    if (all.what !== 'percentile') delete all.part;
    else all.part ??= '0.9';
    if (!all.by?.length || (all.what !== 'last' && all.what !== 'first')) delete all.by;
    if (!all.where) delete all.where;
    onChange({ aggregate: all });
  };
  const table = 'name' in of ? of.name : (about.tableOf({ aggregate: own }) ?? tableIn(of));
  const sort: Sort = 'name' in of ? 'number' : sortOf(of, about.known);
  const all = table ? about.fields({ aggregate: { what: 'count', of: { name: table } } }) : [];
  const isDated = all.some((field) => field.startsWith('Calendar['));
  const isPlain = 'field' in of || 'name' in of || 'hole' in of;
  const swap = numberSections(
    about,
    self,
    (x) => {
      // Another field keeps how it is taken together, where that can be.
      const next = 'aggregate' in x ? x.aggregate : null;
      const takes = WHATS.find(([one]) => one === what)![2];
      const isAlike =
        next &&
        'field' in next.of &&
        takes.includes(sortOfField(next.of.field, about.known.tables));
      if (isAlike && !('name' in of)) set({ of: next.of });
      else onChange(x);
    },
    { aggregate: { what: 'count', of } },
    { alone: true },
  );
  return (
    <div className="dm-together">
      <div className="dm-words">
        <Chip
          name="How to take it together"
          text={whatName(what, sort)}
          disabled={!editable}
          groups={[WHATS.slice(0, 7), WHATS.slice(7, 9), WHATS.slice(9)].map((group) =>
            group
              .filter(([one, , takes]) =>
                'name' in of
                  ? one === 'count'
                  : takes.includes(sort) && (isDated || !/st$/.test(one)),
              )
              .map(([one]) =>
                entry(one, whatName(one, sort), () => set({ what: one }), {
                  checked: one === what,
                }),
              ),
          )}
        />
        {part !== undefined && <Percentile part={part} onChange={(part) => set({ part })} />}
        <span className="dm-word">of</span>
        {isPlain && (
          <ChipFinder
            name="What to take together"
            text={
              'field' in of
                ? splitField(of.field).field
                : 'name' in of
                  ? `rows of ${of.name}`
                  : 'Choose'
            }
            isOpen={'hole' in of}
            disabled={!editable}
            sections={swap}
          />
        )}
        {(what === 'last' || what === 'first') && table && (
          <>
            <span className="dm-word">for</span>
            <ChipFinder
              several
              name="For which one a day of its own"
              text={
                by.length ? `each ${by.map((f) => splitField(f).field).join(', ')}` : 'all together'
              }
              disabled={!editable}
              sections={[
                {
                  items: [
                    entry('together', 'All together', () => set({ by: [] }), {
                      checked: !by.length,
                    }),
                  ],
                },
                ...fieldSections(
                  rowFields(about, table),
                  (field) =>
                    set({
                      by: by.includes(field) ? by.filter((f) => f !== field) : [...by, field],
                    }),
                  { now: by },
                ),
              ]}
            />
          </>
        )}
      </div>
      {!isPlain && table && (
        <Formula
          is={of}
          name="In each row"
          rows={{ fields: rowFields(about, table) }}
          onChange={(x) => set({ of: x })}
        />
      )}
      {where && table && (
        <div className="dm-words">
          <span className="dm-word">Only where</span>
          <Conditions
            is={where}
            lefts={{ fields: all, table, metrics: what === 'countunique' }}
            onChange={(next) => set({ where: next ?? undefined })}
          />
        </div>
      )}
    </div>
  );
}

function Percentile({ part, onChange }: { part: string; onChange: (part: string) => void }) {
  const { editable } = useHere();
  const now = String(+(+part * 100).toFixed(4));
  return (
    <ChipPanel name="Which percentile" text={`${now}%`} disabled={!editable}>
      {(close) => (
        <NumberPanel
          name="Which percentile"
          value={now}
          usual={['10', '25', '50', '75', '90', '95', '99']}
          onPick={(value) =>
            +value >= 0 && +value <= 100 && onChange(String(+(+value / 100).toFixed(6)))
          }
          onDone={close}
        />
      )}
    </ChipPanel>
  );
}

/** The words that can take together what a metric gives for each customer. */
const PER_EACH: What[] = ['average', 'median', 'min', 'max', 'sum', 'percentile', 'stdev', 'count'];

/** A metric that is worked out for each customer, or for each of something else, and then taken together. */
function PerEach({ of: own, onChange }: { of: Aggregate; onChange: (x: Expr) => void }) {
  const { about, self, editable } = useHere();
  const { what, of, part, by = [], where } = own;
  const set = (next: Partial<Aggregate>) => {
    const all = { ...own, ...next };
    if (all.what !== 'percentile') delete all.part;
    else all.part ??= '0.9';
    if (!all.where) delete all.where;
    onChange({ aggregate: all });
  };
  const fields = about.fields(of);
  const table = about.tableOf(of);
  return (
    <div className="dm-together">
      <div className="dm-words">
        <Chip
          name="How to take them together"
          text={whatName(what)}
          disabled={!editable}
          groups={[
            PER_EACH.map((one) =>
              entry(one, whatName(one), () => set({ what: one }), { checked: one === what }),
            ),
          ]}
        />
        {part !== undefined && <Percentile part={part} onChange={(part) => set({ part })} />}
        <span className="dm-word">of</span>
        {'name' in of || 'hole' in of ? (
          <ChipFinder
            name="What to work out for each"
            text={'name' in of ? labelOf(of, about.known) : 'Choose'}
            isOpen={'hole' in of}
            disabled={!editable}
            sections={numberSections(about, self, (x) => set({ of: x }), of, { alone: true })}
          />
        ) : (
          <Formula is={of} name="What to work out for each" onChange={(x) => set({ of: x })} />
        )}
        <span className="dm-word">for each</span>
        <ChipFinder
          several
          name="For each of what"
          text={by.map((field) => splitField(field).field).join(' and ')}
          disabled={!editable}
          sections={fieldSections(
            fields,
            (field) => {
              const isOn = by.includes(field);
              // One has to stay.
              if (!isOn || by.length > 1)
                set({ by: isOn ? by.filter((one) => one !== field) : [...by, field] });
            },
            { now: by },
          )}
        />
      </div>
      {where && (
        <div className="dm-words">
          <span className="dm-word">Only where</span>
          <Conditions
            is={where}
            lefts={{ fields, metrics: true, ...(table && { table }) }}
            onChange={(next) => set({ where: next ?? undefined })}
          />
        </div>
      )}
    </div>
  );
}

/** The table of the first field in it, while the formula is not whole yet. */
function tableIn(x: Expr): string | undefined {
  const { base } = stepsOf(x);
  return 'field' in base ? splitField(base.field).table : undefined;
}

function Words({ children }: { children: ReactNode }) {
  return <span className="dm-word">{children}</span>;
}

/** A step in words, with a menu for each of them. */
function OneStep({
  step,
  of,
  rows,
  onChange,
}: {
  step: Step;
  of: Expr;
  rows?: Rows;
  onChange: (step: Step | null) => void;
}) {
  const { about, editable } = useHere();
  const off = { disabled: !editable };
  switch (step.do) {
    case 'sum':
      return (
        <div className="dm-words">
          <Chip
            name="What to do"
            text={SUMS.find(([op]) => op === step.op)![1]}
            {...off}
            groups={[
              SUMS.map(([op, name]) =>
                entry(op, name, () => onChange({ ...step, op }), { checked: op === step.op }),
              ),
            ]}
          />
          <Formula
            is={step.by}
            name={SUMS.find(([op]) => op === step.op)![1]}
            rows={rows}
            onChange={(by) => onChange({ ...step, by })}
          />
        </div>
      );
    case 'where': {
      const table = about.tableOf(of);
      return (
        <div className="dm-words">
          <Words>Only where</Words>
          <Conditions
            is={step.is}
            lefts={{ fields: about.fields(of), ...(table && { table }) }}
            onChange={(is) => onChange(is && { ...step, is })}
          />
        </div>
      );
    }
    case 'at':
      return (
        <div className="dm-words">
          <Words>As it was</Words>
          <EarlierChips when={step.when} onChange={(when) => onChange({ ...step, when })} />
        </div>
      );
    case 'growth':
    case 'difference':
      return (
        <div className="dm-words">
          <Chip
            name="How to compare"
            text={step.do === 'growth' ? 'Growth' : 'Difference'}
            {...off}
            groups={[
              [
                entry(
                  'growth',
                  'Growth',
                  () => onChange({ do: 'growth', when: step.when, less: 0 }),
                  { checked: step.do === 'growth' },
                ),
                entry(
                  'difference',
                  'Difference',
                  () => onChange({ do: 'difference', when: step.when }),
                  {
                    checked: step.do === 'difference',
                  },
                ),
              ],
            ]}
          />
          <Words>from</Words>
          <EarlierChips when={step.when} onChange={(when) => onChange({ ...step, when })} />
        </div>
      );
    case 'over':
      return (
        <div className="dm-words">
          <Words>Over</Words>
          <WindowChips window={step.window} onChange={(window) => onChange({ ...step, window })} />
        </div>
      );
    case 'up_to':
      return (
        <div className="dm-words">
          <Words>Up to the last day of</Words>
          <ChipFinder
            name="Which table"
            text={step.table}
            {...off}
            sections={tableSections(about, (table) => onChange({ ...step, table }), step.table)}
          />
        </div>
      );
    case 'reaching':
    case 'open_until': {
      const table = about.tableOf(of);
      const isOpen = step.do === 'open_until';
      const fields = table ? rowFields(about, table, [isOpen ? 'date' : 'text']) : [];
      return (
        <div className="dm-words">
          <Words>{isOpen ? 'Still open, by' : 'All who got at least that far in'}</Words>
          <ChipFinder
            name={isOpen ? 'Which date ends it' : 'Which stages'}
            text={splitField(step.field).field}
            {...off}
            sections={fieldSections(fields, (field) => onChange({ ...step, field }), {
              now: [step.field],
            })}
          />
        </div>
      );
    }
    case 'of':
    case 'share_of':
      return (
        <div className="dm-words">
          <Chip
            name="The whole or a share"
            text={step.do === 'of' ? 'For' : 'Share of'}
            {...off}
            groups={[
              [
                entry('share', 'Share of', () => onChange({ ...step, do: 'share_of' }), {
                  checked: step.do === 'share_of',
                }),
                entry('of', 'For', () => onChange({ ...step, do: 'of' }), {
                  checked: step.do === 'of',
                }),
              ],
            ]}
          />
          <ChipFinder
            several
            name="Which whole"
            text={wholeName(step.whole)}
            {...off}
            sections={wholeSections(
              about.fields(of),
              (whole) => onChange({ ...step, whole }),
              step.whole,
            )}
          />
        </div>
      );
    case 'round':
      return (
        <div className="dm-words">
          <Words>Rounded to</Words>
          {step.places && !('number' in step.places) ? (
            <Formula
              is={step.places}
              name="How many decimals"
              rows={rows}
              onChange={(places) => onChange({ ...step, places })}
            />
          ) : (
            <Chip
              name="How many decimals"
              text={decimals(step.places && 'number' in step.places ? +step.places.number : 0)}
              {...off}
              groups={[
                [0, 1, 2, 3, 4, 6, 9].map((n) =>
                  entry(
                    String(n),
                    decimals(n),
                    () => onChange(n ? { do: 'round', places: num(n) } : { do: 'round' }),
                    { checked: same(step.places ?? num(0), num(n)) },
                  ),
                ),
              ]}
            />
          )}
        </div>
      );
    case 'abs':
      return <Words>Without its sign</Words>;
    case 'minus':
      return <Words>With the sign turned</Words>;
    case 'hour':
      return <Words>Its hour</Words>;
    case 'day':
      return <Words>Its day</Words>;
    case 'seconds':
      return (
        <div className="dm-words">
          <Words>{step.to ? 'Seconds until' : 'In seconds'}</Words>
          {step.to && (
            <Formula
              is={step.to}
              name="Seconds until"
              rows={rows}
              onChange={(to) => onChange({ ...step, to })}
            />
          )}
        </div>
      );
    case 'ifblank':
      return (
        <div className="dm-words">
          <Words>Where blank</Words>
          <Formula
            is={step.other}
            name="Where blank"
            rows={rows}
            onChange={(other) => onChange({ ...step, other })}
          />
        </div>
      );
  }
}

const decimals = (n: number) =>
  n === 0 ? 'a whole number' : n === 1 ? '1 decimal' : `${n} decimals`;

const datedTables = (about: ReturnType<typeof useHere>['about']) =>
  about.known.tables
    .map(({ name }) => name)
    .filter((name) =>
      about
        .fields({ aggregate: { what: 'count', of: { name } } })
        .some((field) => field.startsWith('Calendar[')),
    );

const tableSections = (
  about: ReturnType<typeof useHere>['about'],
  onPick: (table: string) => void,
  now?: string,
): Section[] => [
  {
    items: datedTables(about).map((table) =>
      entry(table, table, () => onPick(table), now ? { checked: table === now } : {}),
    ),
  },
];

/** How many, where a menu names the unit beside it. */
function Count({ name, n, onChange }: { name: string; n: number; onChange: (n: number) => void }) {
  const { editable } = useHere();
  return (
    <ChipPanel name={name} text={String(n)} disabled={!editable}>
      {(close) => (
        <NumberPanel
          name={name}
          value={String(n)}
          usual={['1', '2', '3', '4', '6', '7', '12', '28', '30', '90']}
          least={1}
          onPick={(value) => onChange(+value)}
          onDone={close}
        />
      )}
    </ChipPanel>
  );
}

function EarlierChips({ when, onChange }: { when: Earlier; onChange: (when: Earlier) => void }) {
  const { editable } = useHere();
  const [n, unit] = when === 'previous' ? [1, null] : [when.ago.n, when.ago.unit];
  const isMore = n > 1;
  const units = UNITS.toReversed();
  return (
    <>
      {isMore && (
        <Count
          name="How many"
          n={n}
          onChange={(next) => onChange({ ago: { n: next, unit: unit! } })}
        />
      )}
      <Chip
        name="Which earlier time"
        text={isMore ? `${unit}s earlier` : earlierText(when)}
        disabled={!editable}
        groups={[
          units.map((one) =>
            entry(
              one,
              upper(isMore ? `${one}s earlier` : earlierText({ ago: { n: 1, unit: one } })),
              () => onChange({ ago: { n, unit: one } }),
              { checked: one === unit },
            ),
          ),
          [
            entry('previous', 'The period before', () => onChange('previous'), {
              checked: when === 'previous',
            }),
            isMore
              ? entry('one', 'Only one back', () => onChange({ ago: { n: 1, unit: unit! } }))
              : entry('more', 'Further back', () =>
                  onChange({ ago: { n: 2, unit: unit ?? 'year' } }),
                ),
          ],
        ]}
      />
    </>
  );
}

const TO_DATE: Unit[] = ['year', 'quarter', 'month', 'week'];

function WindowChips({ window, onChange }: { window: Window; onChange: (window: Window) => void }) {
  const { editable } = useHere();
  const last = typeof window === 'object' && 'last' in window ? window.last : null;
  return (
    <>
      {last && (
        <>
          <Words>the last</Words>
          <Count
            name="How many"
            n={last.n}
            onChange={(n) => onChange({ last: { n, unit: last.unit } })}
          />
        </>
      )}
      <Chip
        name="Which days"
        text={last ? unitName(last.unit, last.n) : windowText(window)}
        disabled={!editable}
        groups={[
          UNITS.map((unit) =>
            entry(
              unit,
              last ? upper(unitName(unit, last.n)) : `The last ${unit}s`,
              () => onChange({ last: { n: last?.n ?? (unit === 'day' ? 28 : 12), unit } }),
              { checked: last?.unit === unit },
            ),
          ),
          [...TO_DATE.map((unit): Window => ({ to_date: { unit } })), 'all_to_date' as const].map(
            (one) =>
              entry(windowText(one), upper(windowText(one)), () => onChange(one), {
                checked: same(one, window),
              }),
          ),
        ]}
      />
    </>
  );
}

const scopeName = (scope: Scope) =>
  'table' in scope ? scope.table : splitField(scope.field).field;

const wholeName = (whole: Whole) =>
  whole === 'total' ? 'the total' : `all ${whole.all.map(scopeName).join(', ')}`;

/** Everything, a table, or one of its fields. With a whole that is there, a press adds one or takes it off. */
function wholeSections(fields: string[], onPick: (whole: Whole) => void, now?: Whole): Section[] {
  const chosen = now && now !== 'total' ? now.all : [];
  const one = (scope: Scope, title: string): Command => {
    const isOn = chosen.some((c) => same(c, scope));
    const rest = chosen.filter((c) => !same(c, scope));
    return entry(
      JSON.stringify(scope),
      title,
      () => (isOn ? rest.length && onPick({ all: rest }) : onPick({ all: [...chosen, scope] })),
      now ? { checked: isOn } : {},
    );
  };
  return [
    {
      items: [
        entry('total', 'The total', () => onPick('total'), now ? { checked: now === 'total' } : {}),
      ],
    },
    ...[...new Set(fields.map((field) => splitField(field).table))].map((table) => ({
      title: table,
      items: [
        one({ table }, `All of ${table}`),
        ...fields
          .filter((field) => splitField(field).table === table)
          .map((field) => one({ field }, `All ${splitField(field).field}`)),
      ],
    })),
  ];
}

/** Everything that can come next. What it needs is chosen in the same menu. */
function Add({
  is,
  name,
  rows,
  onChange,
}: {
  is: Expr;
  /** Without one it has words of its own. */
  name?: string;
  rows?: Rows;
  onChange: (is: Expr) => void;
}) {
  const { about, self } = useHere();
  const entries = useNumbers(rows);
  const add = (step: Step) => onChange(after(is, step));
  const menu = (id: string, title: string, within: Command[][]): MenuEntry => ({
    id,
    title,
    within,
  });
  const isNumber = sortOf(is, about.known) === 'number';
  const sums = (ask: Ask) =>
    isNumber
      ? SUMS.flatMap(([op, title]) =>
          ask(
            op,
            title,
            entries((by) => add({ do: 'sum', op, by })),
          ),
        )
      : [];
  const { tables } = about.known;
  const isDate = sortOf(is, about.known) === 'date';
  /** Only days can be counted, so a date with a time gives its day first. */
  const dayOf = (x: Expr): Expr =>
    'field' in x && kindOf(x.field, tables) === 'datetime' ? { call: ['day', [x]] } : x;
  const isTime = (field: string) => kindOf(field, tables) === 'datetime' || about.isClock(field);
  /** What a date or a clock time can give. */
  const times = (ask: Ask, { fields }: Rows): MenuEntry[] => {
    const others = fields.filter((field) => !('field' in is) || field !== is.field);
    const dates = (title: string, make: (x: Expr) => Expr) =>
      ask(
        title,
        title,
        fieldSections(
          others.filter((field) => sortOfField(field, tables) === 'date'),
          (field) => onChange(make(dayOf({ field }))),
        ),
      );
    const minutes = (to?: Expr) =>
      onChange({ two: ['/', after(is, { do: 'seconds', ...(to && { to }) }), num(60)] });
    return [
      ...(isDate
        ? [
            ...dates('Days since', (x) => ({ two: ['-', dayOf(is), x] })),
            ...dates('Days until', (x) => ({ two: ['-', x, dayOf(is)] })),
          ]
        : []),
      ...('field' in is && isTime(is.field)
        ? [
            entry('hour', 'Hour', () => add({ do: 'hour' })),
            entry('minutes', 'In minutes', () => minutes()),
            ...ask(
              'minutes until',
              'Minutes until',
              fieldSections(others.filter(isTime), (field) => minutes({ field })),
            ),
          ]
        : []),
    ];
  };
  const groupsOf = ({ words }: Rows): MenuEntry[] =>
    words && isNumber
      ? [
          entry('groups', 'In groups', () => {
            const [low, high] = about.endsOf(is) ?? [];
            const to =
              typeof low === 'number' && typeof high === 'number' ? halfway(low, high) : '10';
            onChange(formulaOfBands({ of: is, op: '<=', groups: [{ to }] }));
          }),
        ]
      : [];
  const more = menu('more', 'More', [
    isNumber
      ? [
          entry('round', 'Round', () => add({ do: 'round' })),
          entry('abs', 'Without its sign', () => add({ do: 'abs' })),
          entry('minus', 'Turn the sign', () => add({ do: 'minus' })),
        ]
      : [],
    [
      ...(isNumber
        ? [entry('zero', 'Blank counts as 0', () => add({ do: 'ifblank', other: num(0) }))]
        : []),
      entry('if', 'Only if', () => {
        const { base } = stepsOf(is);
        const left: Expr = rows && 'field' in base ? base : is;
        onChange({ call: ['if', [firstCondition(left, sortOf(left, about.known)), is]] });
      }),
    ],
  ]);
  const groups = (ask: Ask): MenuEntry[][] => {
    if (rows) return [times(ask, rows), sums(ask), [...groupsOf(rows), more]];
    const fields = about.fields(is);
    const { base, steps } = stepsOf(is);
    const last = steps.at(-1);
    const isDated = fields.some((field) => field.startsWith('Calendar['));
    // Where customers are counted or gone through one by one, a metric can say which of them.
    const picks =
      !steps.length &&
      'aggregate' in base &&
      (base.aggregate.what === 'countunique' || isPerEach(base.aggregate)) &&
      base.aggregate;
    const inRow =
      !steps.length &&
      'aggregate' in base &&
      !isPerEach(base.aggregate) &&
      !('name' in base.aggregate.of);
    const own = 'aggregate' in base ? base.aggregate : null;
    const table = own && (about.tableOf(base) ?? tableIn(own.of));
    const isPlainSum =
      inRow && table && own && 'field' in own.of && sortOf(own.of, about.known) === 'number';
    const compare = (kind: 'growth' | 'difference', title: string) =>
      [YEAR_AGO, 'previous' as const].map((when) =>
        entry(`${kind} ${earlierText(when)}`, `${title} from ${earlierText(when)}`, () =>
          add(kind === 'growth' ? { do: 'growth', when, less: 0 } : { do: 'difference', when }),
        ),
      );
    const over = (window: Window) =>
      entry(windowText(window), upper(windowText(window)), () => add({ do: 'over', window }));
    return [
      [
        ...ask('where', 'Only where', [
          ...(picks
            ? [
                metricSection(about, self, (left) => {
                  const one = firstCondition(left, sortOf(left, about.known));
                  const where: Expr = picks.where ? { two: ['and', picks.where, one] } : one;
                  onChange({ aggregate: { ...picks, where } });
                }),
              ]
            : []),
          ...fieldSections(fields, (field) => {
            const one = firstCondition({ field }, sortOfField(field, about.known.tables));
            // It goes on with the conditions that are there.
            if (last?.do === 'where')
              onChange(
                formulaOf({
                  base,
                  steps: steps.with(-1, { do: 'where', is: { two: ['and', last.is, one] } }),
                }),
              );
            else add({ do: 'where', is: one });
          }),
        ]),
        menu('compare', 'Compare', [
          isDated && isNumber ? compare('growth', 'Growth') : [],
          isDated && isNumber ? compare('difference', 'Difference') : [],
          isDated
            ? [YEAR_AGO, 'previous' as const].map((when) =>
                entry(`at ${earlierText(when)}`, `Only ${earlierText(when)}`, () =>
                  add({ do: 'at', when }),
                ),
              )
            : [],
        ]),
        ...ask(
          'share',
          'Share of',
          isNumber ? wholeSections(fields, (whole) => add({ do: 'share_of', whole })) : [],
        ),
        ...ask(
          'per',
          'Average per',
          isNumber ? fieldSections(fields, (field) => onChange(averagePer(is, field))) : [],
        ),
        menu('over', 'Over time', [
          isDated
            ? [
                over({ last: { n: 7, unit: 'day' } }),
                over({ last: { n: 28, unit: 'day' } }),
                over({ last: { n: 12, unit: 'month' } }),
              ]
            : [],
          isDated
            ? [...TO_DATE.map((unit) => over({ to_date: { unit } })), over('all_to_date')]
            : [],
          isDated
            ? ask(
                'up_to',
                'Up to the last day of',
                tableSections(about, (one) => add({ do: 'up_to', table: one })),
              )
            : [],
          isDated && isNumber && table
            ? ask(
                'open_until',
                'Still open, by',
                fieldSections(rowFields(about, table, ['date']), (field) =>
                  add({ do: 'open_until', field }),
                ),
              )
            : [],
        ]),
      ],
      sums(ask),
      [
        ...(isPlainSum
          ? [
              menu('row', 'In each row', [
                SUMS.flatMap(([op, title]) =>
                  ask(
                    `row ${op}`,
                    title,
                    rowSections({ fields: rowFields(about, table) }, ['number'], (field) =>
                      sortOfField(field, about.known.tables),
                    )((by) => onChange({ aggregate: { ...own, of: { two: [op, own.of, by] } } })),
                  ),
                ),
              ]),
            ]
          : []),
        ...ask(
          'of',
          'The whole',
          wholeSections(fields, (whole) => add({ do: 'of', whole })),
        ),
        more,
      ],
    ];
  };
  return (
    <MenuThenFinder
      name={name ?? 'Add a step'}
      groups={groups}
      trigger={
        name ? (
          <IconButton size="sm" className="dm-more" label={name}>
            <Plus size={14} aria-hidden="true" />
          </IconButton>
        ) : (
          <button type="button" className="dm-add">
            <Plus size={14} aria-hidden="true" />
            Add
          </button>
        )
      }
    />
  );
}
