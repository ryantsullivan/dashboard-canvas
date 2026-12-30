// Which rows count, or when something holds: conditions one under the other, each with a menu for every word.
import { useState } from 'react';
import { IconButton } from '@canvas/design';
import { Plus, X } from '@canvas/design/icons';
import { useHere } from './about.ts';
import {
  Chip,
  ChipFinder,
  FinderButton,
  Row,
  entry,
  fieldSections,
  metricSection,
  numberSections,
  type Section,
} from './Choose.tsx';
import {
  HOLE,
  comparing,
  conditionOf,
  isLiteral,
  partsOf,
  splitField,
  stepsOf,
  togetherOf,
  type Condition,
  type Expr,
} from './formula.ts';
import { Formula } from './Formula.tsx';
import { labelOf, sortOf } from './naming.ts';
import { HOWS, JOINS, howName, type Sort } from './words.ts';
import { ValueChip } from './Values.tsx';

/** What the left side of a condition is chosen from. */
export interface Lefts {
  /** Fields of the rows, or nothing where metrics are compared. */
  fields?: string[];
  /** The table whose rows are added up. */
  table?: string;
  /** Metrics too: they pick customers, where the fields pick rows. */
  metrics?: boolean;
}

/** The condition that a new row begins with. */
export function firstCondition(left: Expr, sort: Sort): Expr {
  if (sort === 'bool') return comparing({ left, how: 'yes', not: false, right: [] });
  const how =
    sort === 'number' && !isYear(left) ? '>' : sort === 'date' && isDay(left) ? '>=' : 'is';
  return comparing({ left, how, not: false, right: [HOLE] });
}

const isYear = (x: Expr) => 'field' in x && x.field === 'Calendar[Year]';
const isDay = (x: Expr) => !('field' in x) || !/^Calendar\[(Week|Month|Quarter)\]$/.test(x.field);

function useLefts({ fields, metrics }: Lefts) {
  const { about, self } = useHere();
  return (onPick: (left: Expr) => void, now?: Expr): Section[] =>
    fields
      ? [
          ...(metrics ? [metricSection(about, self, onPick, now)] : []),
          ...fieldSections(
            fields,
            (field) => onPick({ field }),
            now ? { now: 'field' in now ? [now.field] : [] } : {},
          ),
        ]
      : numberSections(about, self, onPick, now, { alone: true });
}

/** Conditions that belong together. Without any left, `onChange` gets null. */
export function Conditions({
  is,
  lefts,
  onChange,
}: {
  is: Expr;
  lefts: Lefts;
  onChange: (is: Expr | null) => void;
}) {
  const { about, editable } = useHere();
  const entries = useLefts(lefts);
  const group = togetherOf(is);
  const { join, items } = group ?? { join: 'all' as const, items: [is] };
  const change = (next: Expr[]) => onChange(conditionOf({ join, items: next }));
  const added = (left: Expr) => firstCondition(left, sortOf(left, about.known));
  const isAll = join === 'all' || join === 'not all';
  const last = items[items.length - 1]!;
  // The next one can also go together with the last one alone, in brackets.
  const [withLast, setWithLast] = useState(false);
  const more = entries((left) => {
    setWithLast(false);
    if (!withLast) change([...items, added(left)]);
    else if (items.length === 1 && !group) onChange({ two: ['or', last, added(left)] });
    else change([...items.slice(0, -1), { two: [isAll ? 'or' : 'and', last, added(left)] }]);
  });
  return (
    <div className="dm-conditions" role="group" aria-label="Conditions">
      {group && (
        <Chip
          name="How they go together"
          text={JOINS.find(([one]) => one === join)![1]}
          disabled={!editable}
          groups={[
            JOINS.map(([one, name]) =>
              entry(one, name, () => onChange(conditionOf({ join: one, items })), {
                checked: one === join,
              }),
            ),
          ]}
        />
      )}
      {items.map((item, at) => {
        const set = (next: Expr | null) =>
          change(next ? items.with(at, next) : items.filter((_, i) => i !== at));
        return (
          <div key={at} className="dm-condition">
            {togetherOf(item) ? (
              <Conditions is={item} lefts={lefts} onChange={set} />
            ) : (
              <One is={item} lefts={lefts} onChange={set} />
            )}
            {editable && (items.length > 1 || group) && !togetherOf(item) && (
              <IconButton
                size="sm"
                className="dm-remove"
                label="Remove this condition"
                onClick={() => set(null)}
              >
                <X size={14} aria-hidden="true" />
              </IconButton>
            )}
          </div>
        );
      })}
      {editable && (
        <FinderButton
          name="Another condition"
          sections={more}
          foot={
            <Row isOn={withLast} onPress={() => setWithLast(!withLast)}>
              {isAll ? 'Or, with the last one' : 'And, with the last one'}
            </Row>
          }
          trigger={
            <button type="button" className="dm-add">
              <Plus size={14} aria-hidden="true" />
              Condition
            </button>
          }
        />
      )}
    </div>
  );
}

/** One condition: what it looks at, how it compares, and with what. */
function One({
  is,
  lefts,
  onChange,
}: {
  is: Expr;
  lefts: Lefts;
  onChange: (is: Expr | null) => void;
}) {
  const { about, editable } = useHere();
  const entries = useLefts(lefts);
  // The person wants something that is worked out on the right, and has not chosen it yet.
  const [worksOut, setWorksOut] = useState(false);
  const parts = partsOf(is);
  const { left, how, not, right } = parts;
  const sort = how === 'yes' ? 'bool' : sortOf(left, about.known);
  const change = (next: Partial<Condition>) => onChange(comparing({ ...parts, ...next }));
  const isPlain = 'field' in left || 'name' in left || 'hole' in left;
  // What a metric gives is compared with a number, and not with a field of a row.
  const isOfRow =
    lefts.fields && !(lefts.metrics && ('name' in left || 'aggregate' in stepsOf(left).base));
  const rows = isOfRow ? { fields: lefts.fields! } : undefined;
  const setRight = (at: number) => (x: Expr) => change({ right: right.with(at, x) });
  const table = 'field' in left && lefts.table ? { table: lefts.table } : {};
  return (
    <div className="dm-words">
      {isPlain ? (
        <ChipFinder
          name="What to look at"
          text={
            'field' in left
              ? splitField(left.field).field
              : 'hole' in left
                ? 'Choose'
                : labelOf(left, about.known)
          }
          isOpen={'hole' in left}
          disabled={!editable}
          sections={entries((next) => {
            // The same comparison, when it still makes sense.
            const isAlike = sortOf(next, about.known) === sort;
            onChange(
              isAlike && how !== 'yes'
                ? comparing({ ...parts, left: next, right: right.map(() => HOLE) })
                : firstCondition(next, sortOf(next, about.known)),
            );
          }, left)}
        />
      ) : (
        <Formula
          is={left}
          name="What to look at"
          rows={rows}
          onChange={(next) => change({ left: next })}
        />
      )}
      <Chip
        name="How it compares"
        text={howName(sort, how, not)}
        disabled={!editable}
        groups={HOWS[sort].map((group) =>
          group.map(([next, turned, name]) =>
            entry(
              `${next} ${turned}`,
              name,
              () => change({ how: next, not: turned, right: rightFor(next, right) }),
              { checked: next === how && turned === not },
            ),
          ),
        )}
      />
      {(how === 'is' && right.every((x) => isLiteral(x) || 'hole' in x)
        ? [right]
        : right.map((x) => [x])
      ).map((values, at) => {
        const [first = HOLE] = values;
        const isWorkedOut = !isLiteral(first) && !('hole' in first);
        return (
          <span key={at} className="dm-value">
            {at > 0 && <span className="dm-word">and</span>}
            {isWorkedOut || worksOut ? (
              <Formula
                is={isWorkedOut ? first : HOLE}
                name="What to compare with"
                rows={rows}
                onChange={(x) => {
                  setWorksOut(false);
                  if (how === 'is') change({ right: [x] });
                  else setRight(at)(x);
                }}
              />
            ) : (
              <ValueChip
                // Another field has other values, and what opens by itself does so again.
                key={`${JSON.stringify(left)} ${how}`}
                name={at > 0 ? 'Last value' : 'Value'}
                left={left}
                sort={sort}
                {...table}
                picked={values}
                as={
                  how === 'contains' || how === 'starts'
                    ? 'letters'
                    : how === 'is' && sort !== 'bool'
                      ? 'several'
                      : 'one'
                }
                onPick={(next) => (how === 'is' ? change({ right: next }) : setRight(at)(next[0]!))}
                {...(how !== 'contains' &&
                  how !== 'starts' && {
                    instead: {
                      title: rows ? 'Another field' : 'Another metric',
                      run: () => setWorksOut(true),
                    },
                  })}
              />
            )}
          </span>
        );
      })}
    </div>
  );
}

/** What was chosen goes along to another way to compare, as far as it fits. */
function rightFor(how: Condition['how'], right: Expr[]): Expr[] {
  if (how === 'blank' || how === 'yes') return [];
  if (how === 'between') return [right[0] ?? HOLE, right[1] ?? HOLE];
  if (how === 'is') return right.length ? right : [HOLE];
  return [right[0] ?? HOLE];
}
