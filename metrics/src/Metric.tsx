// One metric: its number now, its words as menus, how it is shown, and its line. The menus and the line are two views
// of the same parts, so a change in one shows in the other at once.
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { PropertyGroup, PropertyRow, Select, browserMenu } from '@canvas/design';
import { CheckCheck, PanelTop, SlidersHorizontal, Workflow } from '@canvas/design/icons';
import type { ModelEdit, ModelView } from '@canvas/design/model';
import { HereContext, type About } from './about.ts';
import {
  isWhole,
  metricNames,
  same,
  type Expr,
  type Format,
  type Metric as Parts,
} from './formula.ts';
import { Formula } from './Formula.tsx';
import { Line, Named, says, useKeptKeys } from './Line.tsx';
import { Combine } from './Combine.tsx';
import { metricLabel, metricOf, newMetric, withFormula } from './naming.ts';
import { alike, inputKeyOf } from './whatif.ts';
import { Now } from './Now.tsx';
import { nameText } from '@dashboard-canvas/widgets';

/** What is called by in an edit. */
export const keyOf = (name: string): string => `metric ${name.toLowerCase()}`;

/** A widget that shows a metric, and going to it. */
export interface Used {
  id: string;
  title: string;
  onOpen: () => void;
}
export type UsedOn = (metric: string) => Used[];
/** More widgets than this are only counted. */
const MANY = 6;

export interface MetricProps {
  view: ModelView;
  about: About;
  /** The key of its line, such as `metric revenue`. */
  open: string;
  editable?: boolean;
  /** Makes all of the edits, or none. What it throws shows beside the line. */
  onEdit: (edits: ModelEdit[]) => void | Promise<unknown>;
  /** Another metric opens: one that this is used in, or this one under its new name. */
  onOpen: (key: string) => void;
  /** The widgets that show it. */
  usedOn?: UsedOn;
  /** Marks it as verified by the person who presses the button, or takes the mark away. Only for a person. */
  onVerify?: (isVerified: boolean) => Promise<unknown>;
  /** More at the end, such as asking the AI about it. */
  children?: ReactNode;
}

/** The panel of a metric. It begins anew for each one. */
export function Metric(props: MetricProps) {
  /** The key of a metric that was just made here. Its name is the first thing to change. */
  const [fresh, setFresh] = useState<string | null>(null);
  const line = props.view.lines.find(({ key }) => key === props.open);
  if (!line) return <p className="dm-says">This metric is not here any more.</p>;
  return (
    <One
      key={line.key}
      {...props}
      text={line.text}
      parts={line.parts?.metric as Parts}
      line={line}
      isFresh={fresh === props.open}
      onMade={setFresh}
    />
  );
}

function One({
  about,
  open,
  text,
  parts,
  line,
  editable = true,
  onEdit,
  onOpen,
  usedOn,
  onVerify,
  children,
  isFresh,
  onMade,
}: MetricProps & {
  text: string;
  parts?: Parts;
  line: ModelView['lines'][number];
  isFresh: boolean;
  onMade: (key: string) => void;
}) {
  // What is not whole yet, or being typed, is only here. The model gets it once it is.
  const [draft, setDraft] = useState<Parts | null>(null);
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
  const looks = useRef(new Map<string, Format>());
  const shown = draft ?? parts;
  const self = parts?.name ?? '';

  const send = async (edits: ModelEdit[], key?: string) => {
    try {
      await onEdit(edits);
      if (key && key !== open) onOpen(key);
    } catch (failed) {
      setProblem(says(failed));
    }
  };
  /** Takes the metric into the model, unless something is missing or wrong. */
  const take = (next: Parts) => {
    setTyped(null);
    setProblem(null);
    setDraft(next);
    if (!isWhole(next.is)) return;
    const wrong = about.describe(next.is, next.name)?.problem;
    if (wrong) return setProblem(wrong.message);
    if (!same(next, parts)) void send([{ op: 'set', key: open, line: { metric: next } }]);
  };
  const setFormula = (is: Expr) => {
    if (!shown) return;
    if (isWhole(shown.is) && shown.format)
      looks.current.set(JSON.stringify(shown.is), shown.format);
    if (!isWhole(is)) take({ ...shown, is });
    else {
      // Its name and look follow what is saved. A formula that was here before gets its look back.
      const next = withFormula({ ...shown, is: parts?.is ?? shown.is }, is, about.known);
      const before = looks.current.get(JSON.stringify(is));
      take(next.format || !before ? next : { ...next, format: before });
    }
    keepKeys();
  };
  const readLine = (words: string): Parts => {
    const read = about.engine.read(words);
    if (!('metric' in read)) throw new Error('A metric is a name, = and a formula.');
    return read.metric as Parts;
  };
  const type = (words: string) => {
    setTyped(words);
    try {
      const next = readLine(words);
      const wrong = about.describe(next.is, next.name)?.problem;
      setProblem(wrong?.message ?? null);
      // The menus follow at once, and the model when the person is done.
      if (!wrong) setDraft(next);
    } catch (failed) {
      setProblem(says(failed));
    }
  };
  const leaveLine = () => {
    if (typed === null) return;
    let next: Parts;
    try {
      next = readLine(typed);
      if (about.describe(next.is, next.name)?.problem) return;
    } catch {
      return;
    }
    setTyped(null);
    if (next.name === self || !parts) {
      if (parts) take(next);
      else void send([{ op: 'set', key: open, line: { metric: next } }], keyOf(next.name));
      return;
    }
    // Another name goes everywhere, and not only on this line.
    const key = keyOf(next.name);
    const edits: ModelEdit[] = [{ op: 'rename', what: 'metric', name: self, to: next.name }];
    if (!same({ ...parts, name: next.name }, next))
      edits.push({ op: 'set', key, line: { metric: next } });
    void send(edits, key);
  };

  let written = text;
  if (draft && isWhole(draft.is))
    try {
      written = about.engine.write({ metric: draft });
    } catch {
      // The line stays as it is saved.
    }
  const used = useMemo(() => about.usedBy(self), [about, self]);
  // As it is saved, also while a word of it is still to be chosen.
  const from = useMemo(
    () =>
      parts
        ? metricNames(parts.is).flatMap((name) => metricOf(name, about.known.metrics) ?? [])
        : [],
    [parts, about],
  );
  const inputs = parts
    ? (about.known.inputs ?? []).filter(({ name }) =>
        metricNames(parts.is).some((one) => alike(one, name)),
      )
    : [];
  const widgets = usedOn?.(self) ?? [];
  const [combines, setCombines] = useState(false);
  const here = useMemo(() => ({ about, self, editable }), [about, self, editable]);
  const isWaiting = !!draft && !isWhole(draft.is);

  return (
    <HereContext value={here}>
      <div ref={panel} className="dm-metric" onFocus={heard}>
        {shown && (
          <>
            <Named
              now={metricLabel(shown)}
              label="Name of the metric"
              editable={editable}
              isFresh={isFresh}
              onName={(label) => take({ ...shown, label })}
            />
            <Now metric={shown} about={about} isWaiting={isWaiting} />
            <div className="dm-built">
              <Formula is={shown.is} name="What to begin with" whole onChange={setFormula} />
              {editable && parts && (
                <Combine
                  about={about}
                  first={{ name: self }}
                  open={combines}
                  onOpenChange={setCombines}
                  onMake={(is) => {
                    const metric = newMetric(is, about.known);
                    const key = keyOf(metric.name);
                    onMade(key);
                    void send([{ op: 'add', line: { metric } }], key);
                  }}
                >
                  <button type="button" className="dm-add" onClick={() => setCombines(true)}>
                    <Workflow size={14} aria-hidden="true" />
                    Combine with another
                  </button>
                </Combine>
              )}
            </div>
          </>
        )}
        {from.length + inputs.length > 0 && (
          <PropertyGroup label="Built from">
            <Chips all={from} onOpen={onOpen}>
              {inputs.map(({ name, label }) => (
                <button
                  key={name}
                  type="button"
                  className="dm-chip"
                  onClick={() => onOpen(inputKeyOf(name))}
                >
                  <SlidersHorizontal size={12} aria-label="Input" /> {label}
                </button>
              ))}
            </Chips>
          </PropertyGroup>
        )}
        {(used.length > 0 || widgets.length > 0) && (
          <PropertyGroup label="Used in">
            <Chips all={used} onOpen={onOpen}>
              {widgets.slice(0, MANY).map(({ id, title, onOpen }) => (
                <button key={id} type="button" className="dm-chip" onClick={onOpen}>
                  <PanelTop size={12} aria-label="Widget" /> {title}
                </button>
              ))}
              {widgets.length > MANY && (
                <span className="dm-word">and {widgets.length - MANY} more</span>
              )}
            </Chips>
            {editable && <p className="dm-says">A change here changes them too.</p>}
          </PropertyGroup>
        )}
        {shown && <Shown metric={shown} editable={editable} onChange={take} />}
        <PropertyGroup label="Line">
          <Line
            label="The metric as a line"
            text={typed ?? written}
            editable={editable}
            isWrong={!!problem}
            onType={type}
            onLeave={leaveLine}
            onEscape={() => {
              setTyped(null);
              setDraft(null);
              setProblem(null);
            }}
          />
          {(problem || !parts) && (
            <p className="dm-problem" role="alert">
              {problem ?? 'This line cannot be read. Mend it here.'}
            </p>
          )}
        </PropertyGroup>
        <Verified
          mark={line.verified}
          // What is still being changed is not what would be marked.
          {...(editable &&
            parts &&
            !draft &&
            !problem &&
            onVerify && {
              onVerify: (is: boolean) =>
                onVerify(is).catch((failed: unknown) => setProblem(says(failed))),
            })}
        />
        {children}
      </div>
    </HereContext>
  );
}

/** Who looked at the metric and found it right. */
function Verified({
  mark,
  onVerify,
}: {
  mark?: { by: string; on: string };
  onVerify?: (isVerified: boolean) => Promise<unknown>;
}) {
  const [waits, setWaits] = useState(false);
  if (!mark && !onVerify) return null;
  const press = () => {
    setWaits(true);
    void onVerify!(!mark).finally(() => setWaits(false));
  };
  return (
    <PropertyGroup label="Verified">
      {mark && (
        <p className="dm-says">
          <CheckCheck size={14} aria-hidden="true" /> By {mark.by}, {nameText(mark.on)}
        </p>
      )}
      {onVerify && (
        <button type="button" className="dm-add" disabled={waits} onClick={press}>
          {!mark && <CheckCheck size={14} aria-hidden="true" />}
          {mark ? 'Remove the mark' : 'Mark as verified'}
        </button>
      )}
      <p className="dm-says">
        {mark ? 'It goes when the metric changes.' : 'Others then see that you checked it.'}
      </p>
    </PropertyGroup>
  );
}

/** Metrics by their labels, each to open. */
function Chips({
  all,
  onOpen,
  children,
}: {
  all: Parts[];
  onOpen: (key: string) => void;
  children?: ReactNode;
}) {
  return (
    <div className="dm-used">
      {all.map((one) => (
        <button
          key={one.name}
          type="button"
          className="dm-chip"
          onClick={() => onOpen(keyOf(one.name))}
        >
          {metricLabel(one)}
        </button>
      ))}
      {children}
    </div>
  );
}

const PLACES: [string, string][] = [
  ['', 'As usual'],
  ...[0, 1, 2, 3, 4].map((n): [string, string] => [String(n), n === 0 ? 'None' : String(n)]),
];

/** How the number looks wherever it is used. */
function Shown({
  metric,
  editable,
  onChange,
}: {
  metric: Parts;
  editable: boolean;
  onChange: (metric: Parts) => void;
}) {
  const { format, good, note, ...rest } = metric;
  const set = (next: Partial<Pick<Parts, 'format' | 'good' | 'note'>>) => {
    const all = { format, good, note, ...next };
    onChange({
      ...rest,
      ...(all.format && { format: all.format }),
      ...(all.good && { good: all.good }),
      ...(all.note && { note: all.note }),
    });
  };
  const [typed, setTyped] = useState(note ?? '');
  return (
    <PropertyGroup label="Look">
      <PropertyRow label="Shown as">
        <Select
          label="Shown as"
          value={format?.kind ?? 'number'}
          disabled={!editable}
          options={[
            ['number', 'Number'],
            ['currency', 'Money'],
            ['percent', 'Percent'],
          ]}
          onChange={(kind) => {
            const { places } = format ?? {};
            set({
              format: {
                kind: kind as Format['kind'],
                ...(places !== undefined && { places }),
              },
            });
          }}
        />
      </PropertyRow>
      <PropertyRow label="Decimals">
        <Select
          label="Decimals"
          value={String(format?.places ?? '')}
          disabled={!editable}
          options={PLACES}
          onChange={(places) => {
            const kind = format?.kind ?? 'number';
            set({ format: places ? { kind, places: +places } : { kind } });
          }}
        />
      </PropertyRow>
      <PropertyRow label="Better">
        <Select
          label="Better"
          value={good ?? ''}
          disabled={!editable}
          options={[
            ['', 'Either way'],
            ['up', 'When it is higher'],
            ['down', 'When it is lower'],
          ]}
          onChange={(next) => set({ good: next === 'up' || next === 'down' ? next : undefined })}
        />
      </PropertyRow>
      <PropertyRow label="Note">
        <input
          className="dc-field"
          aria-label="Note"
          placeholder="What it means"
          value={typed}
          readOnly={!editable}
          {...browserMenu}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={() => typed.trim() !== (note ?? '') && set({ note: typed.trim() || undefined })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            else if (e.key === 'Escape') {
              e.stopPropagation();
              setTyped(note ?? '');
            }
          }}
        />
      </PropertyRow>
    </PropertyGroup>
  );
}
