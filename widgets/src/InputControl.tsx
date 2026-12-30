// An input of the model on the page, as a slider or a number box, and a way to find where it reaches a target.
import { useState, type CSSProperties, type FormEvent } from 'react';
import { Button, IconButton, Range, Select } from '@canvas/design';
import { RotateCcw, Target } from '@canvas/design/icons';
import { inputText, stepped, typedNumber, type Aim, type Input, type InputAs } from './inputs.ts';
import { Popup } from './Popup.tsx';

export interface InputProps {
  input: Input;
  as: InputAs;
  value: number;
  /** The scenario that it is in now. */
  from?: string;
  /** What it can bring to a target. Without any, there is no button for it. */
  aims: Aim[];
  money?: string;
  onMove: (to: number) => void;
  /** Gives the words for what came of it. */
  onReach: (aim: string, goal: number) => string;
}

export function InputControl({ input, as, value, from, aims, money, onMove, onReach }: InputProps) {
  const { label, start, lowest, highest, step } = input;
  const says = (n: number) => inputText(n, input, money);
  const part = (n: number) => (highest > lowest ? (n - lowest) / (highest - lowest) : 0);
  return (
    <div className="db-filter db-input" data-moved={value !== start || undefined}>
      <div className="db-input-top">
        <span className="db-filter-name">{label}</span>
        {from && <span className="db-from">{from}</span>}
        <span className="db-input-keys">
          {value !== start && (
            <IconButton size="sm" label={`Reset to ${says(start)}`} onClick={() => onMove(start)}>
              <RotateCcw size={14} aria-hidden="true" />
            </IconButton>
          )}
          {aims.length > 0 && <Reach {...{ aims, label, onReach }} />}
        </span>
        <Typed input={input} value={value} money={money} onMove={onMove} />
      </div>
      {as === 'slider' && (
        <div
          className="db-slider db-one"
          style={
            {
              '--from': Math.min(part(value), part(start)),
              '--to': Math.max(part(value), part(start)),
              '--start': part(start),
            } as CSSProperties
          }
        >
          <Range
            label={label}
            min={lowest}
            max={highest}
            step={step}
            value={value}
            aria-valuetext={says(value)}
            onChange={(e) => onMove(Number(e.target.value))}
          />
        </div>
      )}
    </div>
  );
}

/** Its number, to be typed over. The arrows go one step. */
function Typed({
  input,
  value,
  money,
  onMove,
}: Pick<InputProps, 'input' | 'value' | 'money' | 'onMove'>) {
  const [typed, setTyped] = useState<string | null>(null);
  const says = (n: number) => inputText(n, input, money);
  const take = () => {
    const to = typed === null ? null : typedNumber(typed, input.format);
    setTyped(null);
    if (to !== null) onMove(Math.min(input.highest, Math.max(input.lowest, to)));
  };
  return (
    <input
      className="dc-field db-typed"
      inputMode="decimal"
      aria-label={`${input.label}, from ${says(input.lowest)} to ${says(input.highest)}`}
      value={typed ?? says(value)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setTyped(e.target.value)}
      onBlur={take}
      onKeyDown={(e) => {
        const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
        if (by) {
          e.preventDefault();
          setTyped(null);
          onMove(stepped(value, by, input));
        } else if (e.key === 'Enter') take();
        else if (e.key === 'Escape' && typed !== null) {
          e.stopPropagation();
          setTyped(null);
        }
      }}
    />
  );
}

function Reach({ aims, label, onReach }: Pick<InputProps, 'aims' | 'onReach'> & { label: string }) {
  const [picked, setPicked] = useState(aims[0]!.id);
  const [typed, setTyped] = useState('');
  const [says, setSays] = useState('');
  const aim = aims.find(({ id }) => id === picked) ?? aims[0]!;
  const find = (e: FormEvent) => {
    e.preventDefault();
    const goal = typedNumber(typed, aim.format);
    setSays(goal === null ? 'Type a number.' : onReach(aim.id, goal));
  };
  return (
    <Popup name="Reach a target" sign={<Target size={14} aria-hidden="true" />}>
      {() => (
        <form className="db-reach" onSubmit={find}>
          {aims.length > 1 ? (
            <Select
              label="Number"
              value={aim.id}
              options={aims.map(({ id, name }) => [id, name])}
              onChange={(id) => {
                setPicked(id);
                setSays('');
              }}
            />
          ) : (
            <span>{aim.name}</span>
          )}
          <input
            className="dc-field"
            inputMode="decimal"
            aria-label={`Target for ${aim.name}`}
            placeholder={aim.format?.kind === 'percent' ? '20%' : '1.2M'}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
          <Button type="submit" size="sm">
            Set {label}
          </Button>
          <p role="status">{says}</p>
        </form>
      )}
    </Popup>
  );
}
