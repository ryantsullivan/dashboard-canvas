// The colors of a table by a limit: a line for each rule, whose words are menus. What is chosen goes into the
// widget's file at once.
import { IconButton, Swatches } from '@canvas/design';
import { Plus, X } from '@canvas/design/icons';
import type { MetricFormat } from '@canvas/design/metrics';
import { Chip, ChipPanel, NumberPanel, Row, entry } from '@dashboard-canvas/metrics';
import {
  cssColor,
  numberText,
  readRule,
  writeRule,
  type ColorRule,
} from '@dashboard-canvas/widgets';

/** A column of numbers of a table. */
export interface NumberColumn {
  /** As a rule names it. */
  name: string;
  label: string;
  format?: MetricFormat;
  /** Its lowest and its highest number now. */
  ends?: [number, number];
  /** Whether it is over other days than another one, so that comparing the two would mislead. */
  isUneven?: boolean;
}

const COLORS = [
  ['danger', 'Red'],
  ['warning', 'Amber'],
  ['success', 'Green'],
].map(([value, name]) => ({ value: value!, name: name!, color: cssColor(value!) }));

const isIt = (name: string) => (one: NumberColumn) =>
  [one.name, one.label].some((own) => own.toLowerCase() === name.toLowerCase());

/** A share is typed as people say it: 20 for 20%. */
const sizeOf = (column?: NumberColumn) => (column?.format?.kind === 'percent' ? 100 : 1);
const tidy = (n: number) => Number(n.toPrecision(12));

/** The rule that a new line begins with: under the target beside it, or under the middle of what is there. */
function firstRule(columns: NumberColumn[], own: NumberColumn): ColorRule {
  const target = columns.find(({ label }) => /\b(target|goal|plan|budget)\b/i.test(label));
  const [low, high] = own.ends ?? [0, 0];
  const isPlan = target && target !== own && target.format?.kind === own.format?.kind;
  const middle = Number(((low + high) / 2).toPrecision(2));
  return { column: own.name, how: 'below', limit: isPlan ? target.name : middle, color: 'danger' };
}

export function Colors({
  columns,
  rules,
  first = 0,
  money,
  onChange,
}: {
  columns: NumberColumn[];
  /** The lines of the file. One that cannot be read stays as it is. */
  rules: string[];
  /** The column that a new rule is about. */
  first?: number;
  money?: string;
  onChange: (rules: string[]) => void;
}) {
  const start = columns[first] ?? columns[0];
  return (
    <div className="dm-conditions db-colors" role="group" aria-label="Color rules">
      {!rules.length && <p className="dm-says">Color the numbers under or over a limit.</p>}
      {rules.map((line, at) => {
        const rule = readRule(line);
        return (
          <div key={at} className="dm-condition">
            {rule ? (
              <One
                rule={rule}
                columns={columns}
                money={money}
                onChange={(next) => onChange(rules.with(at, writeRule(next)))}
              />
            ) : (
              <span className="dm-word">{line}</span>
            )}
            <IconButton
              size="sm"
              className="dm-remove"
              label="Remove this color"
              onClick={() => onChange(rules.filter((_, i) => i !== at))}
            >
              <X size={14} aria-hidden="true" />
            </IconButton>
          </div>
        );
      })}
      {columns.some(({ isUneven }) => isUneven) &&
        rules.some((line) => typeof readRule(line)?.limit === 'string') && (
          <p className="dm-says">Where dates differ, only what is clear gets a color.</p>
        )}
      {start && (
        <button
          type="button"
          className="dm-add"
          onClick={() => onChange([...rules, writeRule(firstRule(columns, start))])}
        >
          <Plus size={14} aria-hidden="true" />
          Color
        </button>
      )}
    </div>
  );
}

function One({
  rule,
  columns,
  money,
  onChange,
}: {
  rule: ColorRule;
  columns: NumberColumn[];
  money?: string;
  onChange: (rule: ColorRule) => void;
}) {
  const { column, how, limit, color } = rule;
  const own = column === undefined ? undefined : columns.find(isIt(column));
  const other = typeof limit === 'string' ? columns.find(isIt(limit)) : undefined;
  const size = sizeOf(own);
  const set = (next: Partial<ColorRule>) => onChange({ ...rule, ...next });
  const others = columns.filter((one) => one !== own);
  const text =
    typeof limit === 'string'
      ? (other?.label ?? limit)
      : // As exact as it was typed.
        numberText(limit, own?.format, { money, decimals: placesOf(tidy(limit * size)) });
  return (
    <div className="dm-words">
      <Chip
        name="Column"
        text={own?.label ?? column ?? 'All numbers'}
        groups={[
          columns.map((one) =>
            entry(one.name, one.label, () => set({ column: one.name }), { checked: one === own }),
          ),
        ]}
      />
      <Chip
        name="How it compares"
        text={how}
        groups={[
          (['below', 'above'] as const).map((one) =>
            entry(one, one, () => set({ how: one }), { checked: one === how }),
          ),
        ]}
      />
      <ChipPanel name="Limit" text={text}>
        {(close) => (
          <>
            <NumberPanel
              name={size === 100 ? 'Limit in percent' : 'Limit'}
              value={typeof limit === 'number' ? String(tidy(limit * size)) : ''}
              ends={own?.ends && [own.ends[0] * size, own.ends[1] * size]}
              onPick={(value) => set({ limit: tidy(+value / size) })}
              onDone={close}
            />
            {others.map((one) => (
              <Row
                key={one.name}
                isOn={one === other}
                onPress={() => {
                  set({ limit: one.name });
                  close();
                }}
              >
                {one.label}
              </Row>
            ))}
          </>
        )}
      </ChipPanel>
      <Swatches
        label="Color"
        value={color}
        options={COLORS}
        onChange={(next) => set({ color: next })}
      />
    </div>
  );
}

const placesOf = (n: number): number => Math.min(10, /\.(\d+)$/.exec(String(n))?.[1]!.length ?? 0);
