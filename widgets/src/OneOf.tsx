// A menu in which one value is always picked, such as the shop that a page is about.
import { useEffect, useRef, useState } from 'react';
import { matching } from '@canvas/design';
import { Check } from '@canvas/design/icons';
import type { MetricValue } from '@canvas/design/metrics';
import { Popup, alongList } from './Popup.tsx';
import { keyOf, nameText } from './text.ts';

/** With more than this many, the list has a search. */
const MANY = 8;

export function OneOf({
  name,
  picked,
  choices,
  onPick,
}: {
  /** The name of the field. */
  name: string;
  picked: MetricValue;
  /** Asked for when the menu opens. `more` are those that are not listed. */
  choices: () => { all: MetricValue[]; more: number };
  onPick: (value: MetricValue) => void;
}) {
  return (
    <Popup name={name} says={nameText(picked)} isOn={false}>
      {(close) => (
        <List
          {...{ name, picked }}
          {...choices()}
          onPick={(value) => {
            close();
            if (keyOf(value) !== keyOf(picked)) onPick(value);
          }}
        />
      )}
    </Popup>
  );
}

function List({
  name,
  picked,
  all,
  more,
  onPick,
}: {
  name: string;
  picked: MetricValue;
  all: MetricValue[];
  more: number;
  onPick: (value: MetricValue) => void;
}) {
  const [typed, setTyped] = useState('');
  const own = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    own.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  const found = typed.trim() ? all.filter((value) => matching(nameText(value), typed) > 0) : all;
  return (
    <div className="db-list" role="group" aria-label={name} onKeyDown={alongList}>
      {all.length > MANY && (
        <input
          type="search"
          className="dc-field"
          aria-label={`Search ${name}`}
          placeholder="Search"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      )}
      <div className="db-choices">
        {found.map((value) => {
          const isIt = keyOf(value) === keyOf(picked);
          return (
            <button
              key={keyOf(value)}
              ref={isIt ? own : undefined}
              type="button"
              className="db-one"
              aria-pressed={isIt}
              onClick={() => onPick(value)}
            >
              <Check size={14} aria-hidden="true" />
              <span className="db-choice">{nameText(value)}</span>
            </button>
          );
        })}
        {!found.length && <p className="db-says">Nothing by that name.</p>}
        {more > 0 && <p className="db-says">{more.toLocaleString('en-US')} more are not listed.</p>}
      </div>
    </div>
  );
}
