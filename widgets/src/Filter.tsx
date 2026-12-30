// A filter over the values of one field. Nothing picked means all of them.
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Checkbox, Radio, matching } from '@canvas/design';
import { Answered } from './Answered.tsx';
import type { MetricValue } from '@canvas/design/metrics';
import { pickedText, toggled } from './picks.ts';
import { Popup, alongList } from './Popup.tsx';
import type { Asked } from './questions.ts';
import { keyOf, nameText } from './text.ts';

export type FilterAs = 'menu' | 'buttons' | 'list';

export interface FilterProps {
  /** The name of its field. */
  name: string;
  /** What `choicesQuestion` gave, asked with the other filters of the page and without this one. */
  asked: Asked;
  picked: MetricValue[];
  onPick: (picked: MetricValue[]) => void;
  as?: FilterAs;
  /** One of them is always picked, as of scenarios, so that there is no All. */
  one?: boolean;
}

/** With more than this many, a list has a search. */
const MANY = 8;

export function Filter({ name, asked, picked, onPick, as = 'menu', one = false }: FilterProps) {
  return (
    <Answered asked={asked} className="db-filter">
      {({ rows, more }) => {
        const given = rows.map(([value]) => value ?? null);
        const there = new Set(given.map(keyOf));
        // What is picked and has nothing under the other filters stays to be seen, and to be let go of.
        const gone = picked.filter((value) => !there.has(keyOf(value)));
        const next = (value: MetricValue) => (one ? [value] : toggled(picked, value));
        const choices = { name, all: [...given, ...gone], gone, more, picked, onPick, one, next };
        if (as === 'list')
          return (
            <>
              <span className="db-filter-name">{name}</span>
              <List {...choices} />
            </>
          );
        const menu = (
          <Popup name={name} says={pickedText(picked)} isOn={!one && picked.length > 0}>
            {() => <List {...choices} />}
          </Popup>
        );
        return as === 'buttons' ? <Buttons {...choices} menu={menu} /> : menu;
      }}
    </Answered>
  );
}

interface Choices {
  name: string;
  all: MetricValue[];
  gone: MetricValue[];
  more: number;
  picked: MetricValue[];
  onPick: (picked: MetricValue[]) => void;
  one: boolean;
  /** What is picked after a press on a value. */
  next: (value: MetricValue) => MetricValue[];
}

function Buttons({ name, all, picked, onPick, one, next, menu }: Choices & { menu: ReactNode }) {
  const room = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(true);
  const count = all.length;
  useLayoutEffect(() => {
    const el = room.current;
    if (!el) return;
    const look = () => {
      // In the middle, so what does not fit goes out at the top as well.
      const inner = [...el.children].map((child) => child.getBoundingClientRect());
      const [top, bottom] = [
        Math.min(...inner.map((r) => r.top)),
        Math.max(...inner.map((r) => r.bottom)),
      ];
      setFits(bottom - top <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1);
    };
    look();
    const watch = new ResizeObserver(look);
    for (const one of [el, ...el.children]) watch.observe(one);
    return () => watch.disconnect();
  }, [count]);
  const has = new Set(picked.map(keyOf));
  const button = (key: string, words: string, on: boolean, then: MetricValue[]) => (
    <Button key={key} size="sm" aria-pressed={on} onClick={() => onPick(then)}>
      {words}
    </Button>
  );
  return (
    <div className="db-fit">
      <div ref={room} className="db-fitting" inert={!fits}>
        <span className="db-filter-name" aria-hidden="true">
          {name}
        </span>
        <div className="db-buttons" role="group" aria-label={name}>
          {!one && button('all', 'All', !picked.length, [])}
          {all.map((value) => {
            const key = keyOf(value);
            return button(`is ${key}`, nameText(value), has.has(key), next(value));
          })}
        </div>
      </div>
      {!fits && menu}
    </div>
  );
}

function List({ name, all, gone, more, picked, onPick, one, next }: Choices) {
  const group = useId();
  const [typed, setTyped] = useState('');
  const has = new Set(picked.map(keyOf));
  const nothing = new Set(gone.map(keyOf));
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
        {!typed.trim() && !one && (
          <Checkbox checked={!picked.length} onChange={() => onPick([])}>
            All
          </Checkbox>
        )}
        {found.map((value) => {
          const key = keyOf(value);
          if (one)
            return (
              <Radio
                key={key}
                name={group}
                checked={has.has(key)}
                onChange={() => onPick(next(value))}
              >
                <span className="db-choice">{nameText(value)}</span>
              </Radio>
            );
          return (
            <Checkbox key={key} checked={has.has(key)} onChange={() => onPick(next(value))}>
              <span className="db-choice">{nameText(value)}</span>
              {nothing.has(key) && <span className="db-none">None here</span>}
            </Checkbox>
          );
        })}
        {!found.length && <p className="db-says">Nothing by that name.</p>}
        {more > 0 && <p className="db-says">{more.toLocaleString('en-US')} more are not listed.</p>}
      </div>
    </div>
  );
}
