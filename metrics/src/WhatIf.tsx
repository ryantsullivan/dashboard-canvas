// The panels of an input, which is a number that readers move, and of a scenario, which has values for some of them.
import { useState, type ReactNode } from 'react';
import { PropertyGroup, PropertyRow, Select, browserMenu } from '@canvas/design';
import { PanelTop, Plus, Trash2 } from '@canvas/design/icons';
import type { ModelEdit, ModelView } from '@canvas/design/model';
import { inputText, typedNumber, type Input } from '@dashboard-canvas/widgets';
import type { About } from './about.ts';
import { FinderButton, entry } from './Choose.tsx';
import { num, type Expr, type Metric } from './formula.ts';
import { Named, says } from './Line.tsx';
import { keyOf, type Used } from './Metric.tsx';
import { freeName, metricLabel, plainName } from './naming.ts';
import {
  inputKeyOf,
  scenarioKeyOf,
  scenarioLine,
  written,
  type InputLine,
  type ScenarioLine,
} from './whatif.ts';

interface PanelProps {
  view: ModelView;
  about: About;
  /** The key of its line, such as `input price_rise`. */
  open: string;
  editable?: boolean;
  /** It was just made, so its name is the first thing to change. */
  isFresh?: boolean;
  onEdit: (edits: ModelEdit[]) => void | Promise<unknown>;
  onOpen: (key: string) => void;
  onClose: () => void;
}

const nowOf = ({ view, open }: PanelProps) => view.lines.find(({ key }) => key === open);

/** Sends edits, and has the words for why they were refused. */
function useEdits(onEdit: PanelProps['onEdit']) {
  const [problem, setProblem] = useState<string | null>(null);
  const send = async (edits: ModelEdit[], then?: () => void) => {
    setProblem(null);
    try {
      await onEdit(edits);
      then?.();
    } catch (failed) {
      setProblem(says(failed));
    }
  };
  const alert = problem && (
    <p className="dm-problem" role="alert">
      {problem}
    </p>
  );
  return { send, alert, refuse: setProblem };
}

/** A number that takes what is typed with Enter or when it is left. */
function Amount({
  label,
  value,
  like,
  money,
  editable,
  onChange,
}: {
  label: string;
  value: number;
  /** The input that it is of, for how it is written. */
  like: Input;
  money?: string;
  editable: boolean;
  onChange: (to: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const take = () => {
    const to = typed === null ? null : typedNumber(typed, like.format);
    setTyped(null);
    if (to !== null && to !== value) onChange(to);
  };
  return (
    <PropertyRow label={label}>
      <input
        className="dc-field"
        inputMode="decimal"
        aria-label={label}
        value={typed ?? inputText(value, like, money)}
        readOnly={!editable}
        {...browserMenu}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={take}
        onKeyDown={(e) => {
          if (e.key === 'Enter') take();
          else if (e.key === 'Escape' && typed !== null) {
            e.stopPropagation();
            setTyped(null);
          }
        }}
      />
    </PropertyRow>
  );
}

const Delete = ({ onPress }: { onPress: () => void }) => (
  <button type="button" className="dm-add" onClick={onPress}>
    <Trash2 size={14} aria-hidden="true" />
    Delete
  </button>
);

const NUMBERS = [
  ['start', 'Start'],
  ['lowest', 'Lowest'],
  ['highest', 'Highest'],
  ['step', 'Step'],
] as const;

export function InputPanel({
  usedOn,
  children,
  ...props
}: PanelProps & {
  /** The widgets that set it. */
  usedOn?: (input: string) => Used[];
  children?: ReactNode;
}) {
  const { about, open, editable = true, isFresh = false, onEdit, onOpen, onClose } = props;
  const parts = nowOf(props)?.parts?.input as InputLine | undefined;
  const { send, alert, refuse } = useEdits(onEdit);
  const input = parts && about.whatIf.inputs.find(({ name }) => name === parts.name);
  if (!input) return <p className="dm-says">This input is not here any more.</p>;
  const set = (more: Partial<InputLine>) =>
    void send([{ op: 'set', key: open, line: { input: { ...parts, ...more } } as never }]);
  /** While its name in formulas still comes from what it was called, that goes along. */
  const rename = (label: string) => {
    const isOwn = parts.name.replace(/_\d+$/, '') === plainName(input.label).replace(/_\d+$/, '');
    const name = isOwn ? freeName(label, about.known) : parts.name;
    const edits: ModelEdit[] = [
      { op: 'set', key: open, line: { input: { ...parts, label } } as never },
    ];
    if (name !== parts.name)
      edits.push({ op: 'rename', what: 'metric', name: parts.name, to: name });
    void send(edits, () => name !== parts.name && onOpen(inputKeyOf(name)));
  };
  const setNumber = (which: (typeof NUMBERS)[number][0], to: number) => {
    const next = { ...input, [which]: to };
    if (next.step <= 0) return refuse('A step is more than nothing.');
    // Another end takes the start along, so that no order of typing is refused.
    if (which === 'lowest') next.start = Math.max(next.start, to);
    if (which === 'highest') next.start = Math.min(next.start, to);
    if (next.lowest >= next.highest) return refuse('The lowest is below the highest.');
    if (next.start < next.lowest || next.start > next.highest)
      return refuse('The start is between the lowest and the highest.');
    set({ start: written(next.start), [which]: written(next[which]) });
  };
  const moved = about.movedBy(input.name);
  const widgets = usedOn?.(input.name) ?? [];
  const scenarios = about.whatIf.scenarios.filter(({ set }) => input.name in set);
  const isUsed = moved.length + widgets.length + scenarios.length > 0;
  /** A number with the input in it, which begins in the most usual way and has menus for any other. */
  const use = (metric: Metric) => {
    const own: Expr = { name: metric.name };
    const it: Expr = { name: input.name };
    const is: Expr =
      input.format?.kind === 'percent'
        ? { two: ['*', own, { two: ['+', num(1), it] }] }
        : { two: ['+', own, it] };
    const label = `${metricLabel(metric)} with ${input.label.charAt(0).toLowerCase()}${input.label.slice(1)}`;
    const made: Metric = {
      ...{ name: freeName(label, about.known), is, label },
      ...(metric.format && { format: metric.format }),
      ...(metric.good && { good: metric.good }),
    };
    void send([{ op: 'add', line: { metric: made } }], () => onOpen(keyOf(made.name)));
  };
  const free = about.known.metrics.filter((one) => !moved.includes(one));
  return (
    <div className="dm-metric">
      <Named
        now={input.label}
        label="Name of the input"
        editable={editable}
        isFresh={isFresh}
        onName={rename}
      />
      <PropertyGroup label="Values">
        {NUMBERS.map(([which, label]) => (
          <Amount
            key={which}
            label={label}
            value={input[which]}
            like={input}
            money={about.money}
            editable={editable}
            onChange={(to) => setNumber(which, to)}
          />
        ))}
        <PropertyRow label="Shown as">
          <Select
            label="Shown as"
            value={input.format?.kind ?? 'number'}
            disabled={!editable}
            options={[
              ['number', 'Number'],
              ['currency', 'Money'],
              ['percent', 'Percent'],
            ]}
            onChange={(kind) => set({ format: { kind: kind as 'number' } })}
          />
        </PropertyRow>
        {alert}
      </PropertyGroup>
      <PropertyGroup label="Moves">
        <div className="dm-used">
          {moved.map((metric) => (
            <button
              key={metric.name}
              type="button"
              className="dm-chip"
              onClick={() => onOpen(keyOf(metric.name))}
            >
              {metricLabel(metric)}
            </button>
          ))}
        </div>
        {!moved.length && <p className="dm-says">No metric goes by it yet.</p>}
        {editable && free.length > 0 && (
          <FinderButton
            name="Use it in a metric"
            sections={[
              {
                items: free.map((metric) =>
                  entry(`metric ${metric.name}`, metricLabel(metric), () => use(metric)),
                ),
              },
            ]}
            trigger={
              <button type="button" className="dm-add">
                <Plus size={14} aria-hidden="true" />
                Use it in a metric
              </button>
            }
          />
        )}
      </PropertyGroup>
      {widgets.length > 0 && (
        <PropertyGroup label="Moved with">
          <div className="dm-used">
            {widgets.map(({ id, title, onOpen }) => (
              <button key={id} type="button" className="dm-chip" onClick={onOpen}>
                <PanelTop size={12} aria-label="Widget" /> {title}
              </button>
            ))}
          </div>
        </PropertyGroup>
      )}
      {children}
      {editable && !isUsed && (
        <Delete onPress={() => void send([{ op: 'remove', key: open }], onClose)} />
      )}
    </div>
  );
}

export function ScenarioPanel(props: PanelProps) {
  const { about, open, editable = true, isFresh = false, onEdit, onOpen, onClose } = props;
  const parts = nowOf(props)?.parts?.scenario as ScenarioLine | undefined;
  const { send, alert } = useEdits(onEdit);
  const { inputs } = about.whatIf;
  if (!parts) return <p className="dm-says">This scenario is not here any more.</p>;
  const { name } = parts;
  const set = Object.fromEntries(parts.set.map(({ input, to }) => [input.toLowerCase(), +to]));
  const valueOf = (input: Input) => set[input.name.toLowerCase()] ?? input.start;
  const save = (next: { name?: string; input?: string; to?: number }) => {
    const all = inputs.map((one) => [one.name, one.name === next.input ? next.to! : valueOf(one)]);
    const scenario = { name: next.name ?? name, set: Object.fromEntries(all) as typeof set };
    const line = { scenario: scenarioLine(scenario, inputs) } as never;
    void send([{ op: 'set', key: open, line }], () => {
      const key = scenarioKeyOf(scenario.name);
      if (key !== open) onOpen(key);
    });
  };
  return (
    <div className="dm-metric">
      <Named
        now={name}
        label="Name of the scenario"
        editable={editable}
        isFresh={isFresh}
        onName={(next) => save({ name: next })}
      />
      <PropertyGroup label="Values">
        {inputs.map((input) => (
          <Amount
            key={input.name}
            label={input.label}
            value={valueOf(input)}
            like={input}
            money={about.money}
            editable={editable}
            onChange={(to) =>
              save({ input: input.name, to: Math.min(input.highest, Math.max(input.lowest, to)) })
            }
          />
        ))}
        {alert}
      </PropertyGroup>
      {editable && <Delete onPress={() => void send([{ op: 'remove', key: open }], onClose)} />}
    </div>
  );
}
