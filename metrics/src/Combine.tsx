// Two numbers made into a new metric: one, what to do, and another. Each is a metric, a field or a number, so what is
// made here can be combined again.
import { useState } from 'react';
import { Popover } from 'radix-ui';
import { Button } from '@canvas/design';
import type { About } from './about.ts';
import { Chip, ChipFinder, Panel, entry, fieldSections, numberSections } from './Choose.tsx';
import { HOLE, after, averagePer, isWhole, splitField, type Expr, type Sum } from './formula.ts';
import { labelOf, newMetric } from './naming.ts';
import { Now } from './Now.tsx';
import { SUMS } from './words.ts';

export function CombineForm({
  about,
  first,
  second,
  onMake,
}: {
  about: About;
  first?: Expr;
  second?: Expr;
  onMake: (is: Expr) => void;
}) {
  const [left, setLeft] = useState<Expr>(first ?? HOLE);
  const [op, setOp] = useState<Sum | 'per'>('/');
  const [right, setRight] = useState<Expr>(second ?? HOLE);
  /** What the first is worked out for, when it is an average per customer. */
  const [each, setEach] = useState<string | null>(null);
  const per = each && isWhole(left) && about.fields(left).includes(each) ? each : null;
  const is =
    op !== 'per' ? after(left, { do: 'sum', op, by: right }) : per ? averagePer(left, per) : HOLE;
  const ready = isWhole(is);
  const problem = ready ? about.describe(is)?.problem : undefined;
  const metric = ready && !problem ? newMetric(is, about.known) : null;
  const word = (x: Expr) => ('hole' in x ? 'Choose' : labelOf(x, about.known));
  const pick = (name: string, x: Expr, set: (x: Expr) => void) => (
    <ChipFinder
      name={name}
      text={word(x)}
      sections={numberSections(about, '', set, x, { alone: true })}
    />
  );
  return (
    <div className="dm-combine">
      <div className="dm-words">
        {pick('First', left, setLeft)}
        <Chip
          name="What to do"
          text={op === 'per' ? 'Average per' : SUMS.find(([one]) => one === op)![1]}
          groups={[
            SUMS.map(([one, title]) =>
              entry(one, title, () => setOp(one), { checked: one === op }),
            ),
            [entry('per', 'Average per', () => setOp('per'), { checked: op === 'per' })],
          ]}
        />
        {op === 'per' ? (
          <ChipFinder
            name="For each of what"
            text={per ? splitField(per).field : 'Choose'}
            sections={fieldSections(about.fields(left), setEach, { now: per ? [per] : [] })}
          />
        ) : (
          pick('Second', right, setRight)
        )}
      </div>
      {problem && (
        <p className="dm-problem" role="alert">
          {problem.message}
        </p>
      )}
      {metric && (
        <div>
          <p className="dm-title">{metric.label}</p>
          <Now metric={metric} about={about} isWaiting={false} />
        </div>
      )}
      <Button size="sm" variant="primary" disabled={!metric} onClick={() => onMake(is)}>
        Make metric
      </Button>
    </div>
  );
}

/** The same in a panel that stands under `children`. */
export function Combine({
  open,
  onOpenChange,
  children,
  ...form
}: Parameters<typeof CombineForm>[0] & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Anchor asChild>{children}</Popover.Anchor>
      <Panel name="Combine metrics">
        <CombineForm
          {...form}
          onMake={(is) => {
            onOpenChange(false);
            form.onMake(is);
          }}
        />
      </Panel>
    </Popover.Root>
  );
}
