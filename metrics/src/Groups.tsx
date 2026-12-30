// An amount in groups, such as “Up to 7” and “Over 7”: one row for each, with where it ends and what it is called.
import { useState } from 'react';
import { IconButton } from '@canvas/design';
import { Plus, X } from '@canvas/design/icons';
import { useHere } from './about.ts';
import { another, bandName, formulaOfBands, type Bands } from './bands.ts';
import { Chip, ChipPanel, entry } from './Choose.tsx';
import type { Expr } from './formula.ts';
import { Formula, type Rows } from './Formula.tsx';
import { NumberPanel } from './Values.tsx';

const ENDS = [
  ['<=', 'Up to'],
  ['<', 'Under'],
] as const;

export function Groups({
  bands,
  rows,
  onChange,
}: {
  bands: Bands;
  rows: Rows;
  onChange: (is: Expr) => void;
}) {
  const { about, editable } = useHere();
  const { of, op, groups, rest } = bands;
  const set = (next: Partial<Bands>) => onChange(formulaOfBands({ ...bands, ...next }));
  const ends = about.endsOf(of);
  const [low, high] = ends ?? [];
  const isKnown = typeof low === 'number' && typeof high === 'number';
  /** By its limits again, once nothing else is said. */
  const named = (name: string, at: number) =>
    name && name !== bandName(bands, at) ? { name } : {};
  return (
    <div className="dm-groups" role="group" aria-label="Groups">
      <div className="dm-words">
        <span className="dm-word">Groups of</span>
        <Formula
          is={of}
          name="What to put in groups"
          rows={{ fields: rows.fields }}
          onChange={(next) => set({ of: next })}
        />
      </div>
      {groups.map(({ to, name }, at) => (
        <div key={at} className="dm-group">
          <span className="dm-words">
            <Chip
              name="How a group ends"
              text={ENDS.find(([one]) => one === op)![1]}
              disabled={!editable}
              groups={[
                ENDS.map(([one, title]) =>
                  entry(one, title, () => set({ op: one }), { checked: one === op }),
                ),
              ]}
            />
            <ChipPanel name="Where it ends" text={to} disabled={!editable}>
              {(close) => (
                <NumberPanel
                  name="Where it ends"
                  value={to}
                  ends={isKnown ? [low, high] : null}
                  onPick={(value) =>
                    // Two that end at the same number would leave one of them empty.
                    !groups.some((one) => +one.to === +value) &&
                    set({ groups: groups.with(at, { ...groups[at]!, to: value }) })
                  }
                  onDone={close}
                />
              )}
            </ChipPanel>
          </span>
          <GroupName
            now={name ?? bandName(bands, at)}
            editable={editable}
            onName={(next) => set({ groups: groups.with(at, { to, ...named(next, at) }) })}
          />
          {editable && (
            <IconButton
              size="sm"
              className="dm-remove"
              label="Remove this group"
              onClick={() =>
                groups.length > 1
                  ? set({ groups: groups.filter((_, i) => i !== at) })
                  : onChange(of)
              }
            >
              <X size={14} aria-hidden="true" />
            </IconButton>
          )}
        </div>
      ))}
      <div className="dm-group">
        <span className="dm-word">The rest</span>
        <GroupName
          now={rest ?? bandName(bands, groups.length)}
          editable={editable}
          onName={(next) => set({ rest: named(next, groups.length).name })}
        />
      </div>
      {editable && (
        <button
          type="button"
          className="dm-add"
          onClick={() => onChange(formulaOfBands(another(bands, isKnown ? high : undefined)))}
        >
          <Plus size={14} aria-hidden="true" />
          Group
        </button>
      )}
    </div>
  );
}

function GroupName({
  now,
  editable,
  onName,
}: {
  now: string;
  editable: boolean;
  onName: (name: string) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const leave = () => {
    const words = typed?.trim();
    setTyped(null);
    if (words !== undefined && words !== now) onName(words);
  };
  return (
    <input
      className="dc-field"
      aria-label="Name of the group"
      value={typed ?? now}
      readOnly={!editable}
      onChange={(e) => setTyped(e.target.value)}
      onBlur={leave}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') leave();
        else if (e.key === 'Escape') {
          e.stopPropagation();
          setTyped(null);
        }
      }}
    />
  );
}
