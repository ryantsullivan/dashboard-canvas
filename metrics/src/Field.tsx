// One field that the model works out for each row: what it holds now, its words as menus, and its line.
import { useMemo, useRef, useState } from 'react';
import { PropertyGroup } from '@canvas/design';
import { Trash2 } from '@canvas/design/icons';
import type { ModelEdit, ModelView } from '@canvas/design/model';
import { nameText, numberText } from '@dashboard-canvas/widgets';
import { HereContext, type About, type FieldLine } from './about.ts';
import { isWhole, joinField, same, splitField, type Expr } from './formula.ts';
import { levelsName } from './levels.ts';
import { Formula } from './Formula.tsx';
import { Line, Named, says, useKeptKeys } from './Line.tsx';
import { keyOf } from './Metric.tsx';
import { metricLabel, sortOf } from './naming.ts';

/** What it is called by in an edit. */
export const fieldKeyOf = (field: string): string => `field ${field.toLowerCase()}`;

export interface FieldProps {
  view: ModelView;
  about: About;
  /** The key of its line, such as `field sales[margin]`. */
  open: string;
  editable?: boolean;
  /** It was just made, so its name is the first thing to change. */
  isFresh?: boolean;
  /** Makes all of the edits, or none. What it throws shows beside the line. */
  onEdit: (edits: ModelEdit[]) => void | Promise<unknown>;
  /** Something else opens: a metric or a field that uses this one, or this one under its new name. */
  onOpen: (key: string) => void;
  onClose: () => void;
}

/** The panel of a worked out field. It begins anew for each one. */
export function Field(props: FieldProps) {
  const line = props.view.lines.find(({ key }) => key === props.open);
  if (!line) return <p className="dm-says">This field is not here any more.</p>;
  return (
    <One
      key={line.key}
      {...props}
      text={line.text}
      parts={line.parts?.field as FieldLine | undefined}
    />
  );
}

function One({
  about,
  open,
  text,
  parts,
  editable = true,
  isFresh = false,
  onEdit,
  onOpen,
  onClose,
}: FieldProps & { text: string; parts?: FieldLine }) {
  // What is not whole yet, or being typed, is only here. The model gets it once it is.
  const [draft, setDraft] = useState<FieldLine | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [seen, setSeen] = useState(text);
  if (seen !== text) {
    setSeen(text);
    setDraft(null);
    setTyped(null);
    setProblem(null);
  }
  const panel = useRef<HTMLDivElement>(null);
  const [heard, keepKeys] = useKeptKeys(panel);
  const shown = draft ?? parts;
  const self = parts?.name ?? '';
  const { table, field: name } = splitField(self || '[]');

  const send = async (edits: ModelEdit[], then?: () => void) => {
    try {
      await onEdit(edits);
      then?.();
    } catch (failed) {
      setProblem(says(failed));
    }
  };
  const take = (next: FieldLine) => {
    setTyped(null);
    setProblem(null);
    setDraft(next);
    if (!isWhole(next.is)) return;
    const wrong = about.wrongInRow(next.is);
    if (wrong) return setProblem(wrong);
    if (!same(next, parts)) void send([{ op: 'set', key: open, line: { field: next } }]);
  };
  /** Another name goes everywhere, and not only on this line. */
  const rename = (to: string, more: ModelEdit[] = []) => {
    const key = fieldKeyOf(joinField(table, to));
    void send([{ op: 'rename', what: 'field', name: self, to }, ...more], () => {
      if (key !== open) onOpen(key);
    });
  };

  const readLine = (words: string): FieldLine => {
    const read = about.engine.read(words);
    if (!('field' in read)) throw new Error('A field is its table and name, = and a formula.');
    const next = read.field as FieldLine;
    if (parts && splitField(next.name).table.toLowerCase() !== table.toLowerCase())
      throw new Error('A field stays in its table.');
    return next;
  };
  const type = (words: string) => {
    setTyped(words);
    try {
      const next = readLine(words);
      const wrong = about.wrongInRow(next.is);
      setProblem(wrong);
      if (!wrong) setDraft(next);
    } catch (failed) {
      setProblem(says(failed));
    }
  };
  const leaveLine = () => {
    if (typed === null) return;
    let next: FieldLine;
    try {
      next = readLine(typed);
      if (about.wrongInRow(next.is)) return;
    } catch {
      return;
    }
    setTyped(null);
    const key = fieldKeyOf(next.name);
    const set: ModelEdit = { op: 'set', key, line: { field: next } };
    if (!parts) void send([{ ...set, key: open }], () => onOpen(key));
    else if (next.name === self) take(next);
    else
      rename(splitField(next.name).field, same({ ...parts, name: next.name }, next) ? [] : [set]);
  };

  let written = text;
  if (draft && isWhole(draft.is))
    try {
      written = about.engine.write({ field: draft });
    } catch {
      // The line stays as it is saved.
    }
  const uses = useMemo(() => about.usesOf(self), [about, self]);
  const isUsed = uses.metrics.length + uses.fields.length + uses.levels.length > 0;
  const fields = useMemo(() => about.fieldsFor(table, self), [about, table, self]);
  const here = useMemo(() => ({ about, self: '', editable }), [about, editable]);
  const wrong =
    problem ??
    (!parts
      ? 'This line cannot be read. Mend it here.'
      : draft
        ? null
        : about.worked.find(({ field }) => field === self)?.problem);

  return (
    <HereContext value={here}>
      <div ref={panel} className="dm-metric" onFocus={heard}>
        {shown && (
          <>
            <Named
              now={name}
              label="Name of the field"
              editable={editable}
              isFresh={isFresh}
              onName={(to) => rename(to)}
            />
            <Holds field={self} is={shown.is} about={about} isSaved={!draft && !wrong} />
            <div className="dm-built">
              <Formula
                is={shown.is}
                name="What to begin with"
                rows={{ fields, words: true }}
                whole
                onChange={(is) => {
                  take({ ...shown, is });
                  keepKeys();
                }}
              />
            </div>
          </>
        )}
        {isUsed && (
          <PropertyGroup label="Used in">
            <div className="dm-used">
              {uses.metrics.map((metric) => (
                <button
                  key={metric.name}
                  type="button"
                  className="dm-chip"
                  onClick={() => onOpen(keyOf(metric.name))}
                >
                  {metricLabel(metric)}
                </button>
              ))}
              {uses.fields.map((field) => (
                <button
                  key={field}
                  type="button"
                  className="dm-chip"
                  onClick={() => onOpen(fieldKeyOf(field))}
                >
                  {splitField(field).field}
                </button>
              ))}
              {uses.levels.map((one) => (
                <button
                  key={one.key}
                  type="button"
                  className="dm-chip"
                  onClick={() => onOpen(one.key)}
                >
                  {levelsName(one)}
                </button>
              ))}
            </div>
            {editable && <p className="dm-says">A change here changes them too.</p>}
          </PropertyGroup>
        )}
        <PropertyGroup label="Line">
          <Line
            label="The field as a line"
            text={typed ?? written}
            editable={editable}
            isWrong={!!wrong}
            onType={type}
            onLeave={leaveLine}
            onEscape={() => {
              setTyped(null);
              setDraft(null);
              setProblem(null);
            }}
          />
          {wrong && (
            <p className="dm-problem" role="alert">
              {wrong}
            </p>
          )}
        </PropertyGroup>
        {editable && !isUsed && (
          <button
            type="button"
            className="dm-add"
            onClick={() => void send([{ op: 'remove', key: open }], onClose)}
          >
            <Trash2 size={14} aria-hidden="true" />
            Delete
          </button>
        )}
      </div>
    </HereContext>
  );
}

/** So many of its values are shown. */
const FEW = 6;

/** What the rows have in it: from the lowest to the highest, or each value and how many rows have it. */
export function Holds({
  field,
  is,
  about,
  isSaved,
}: {
  field: string;
  is: Expr;
  about: About;
  /** Values can only be counted once the model has the field. */
  isSaved: boolean;
}) {
  const sort = sortOf(is, about.known);
  if (!isWhole(is)) return <p className="dm-says">Choose what is missing.</p>;
  if (sort === 'number' || sort === 'date') {
    const [low, high] = about.endsOf(is) ?? [];
    const text = (value: typeof low) =>
      typeof value === 'number' ? numberText(value) : nameText(value ?? null);
    return low === undefined || low === null || typeof low === 'object' ? null : (
      <p className="dm-says" aria-live="polite">
        {low === high ? text(low) : `From ${text(low)} to ${text(high)}`}
      </p>
    );
  }
  if (!isSaved) return null;
  const { table } = splitField(field);
  let rows;
  try {
    const count = about.text({ aggregate: { what: 'count', of: { name: table } } })!;
    ({ rows } = about.engine.ask({
      metrics: [{ name: 'shown_now', is: count }],
      by: [field],
      limit: FEW + 1,
    }));
  } catch {
    return null;
  }
  return (
    <ul className="dm-holds" aria-label={`Rows of ${table}`}>
      {rows.slice(0, FEW).map(([value, count], at) => (
        <li key={at}>
          <span>{nameText(value!)}</span>
          <span>{typeof count === 'number' ? numberText(count) : ''}</span>
        </li>
      ))}
      {rows.length > FEW && <li>And more</li>}
    </ul>
  );
}
