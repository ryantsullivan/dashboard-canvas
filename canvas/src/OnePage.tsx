// A page about one thing, such as one shop: what its top says, the way back, and the ways to open it from another page.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Button, typesIn, type Command, type MenuEntry } from '@canvas/design';
import { ArrowLeft, ArrowRight } from '@canvas/design/icons';
import { OneOf } from '@dashboard-canvas/widgets';
import type { Page } from './dashboard';
import type { Numbers, Opens } from './numbers';

const ICON = <ArrowRight size={16} aria-hidden="true" />;

/** The commands that open the pages about something: Open Harbour. Where several fit, a menu lists them by their names. */
export function opensMenu(all: Opens[], onOpen: (one: Opens) => void): MenuEntry[] {
  const command = (one: Opens, title: string): Command => ({
    ...{ id: `open.${one.page}`, title, group: 'View', keys: '', icon: ICON },
    keywords: ['drill through', 'details', 'its page', one.title],
    enabled: true,
    run: () => onOpen(one),
  });
  const names = [...new Set(all.map(({ name }) => name))];
  return names.map((name) => {
    const [first, ...others] = all.filter((one) => one.name === name);
    if (!others.length) return command(first!, `Open ${name}`);
    return {
      ...{ id: `open ${name}`, title: `Open ${name}`, icon: ICON },
      within: [[first!, ...others].map((one) => ({ ...command(one, one.title), icon: undefined }))],
    };
  });
}

/** Buttons that open what is picked. They come and go at the end of the line at the top, where they move nothing. */
export function OpenPicked({
  numbers,
  pages,
  onOpen,
}: {
  numbers: Numbers;
  pages: Page[];
  onOpen: (one: Opens) => void;
}) {
  useSyncExternalStore(numbers.subscribe, numbers.getBar);
  const all = numbers.opensFrom(pages);
  // More would be a second menu of pages.
  return all.slice(0, 3).map((one) => (
    <Button key={one.page} size="sm" className="db-open-picked" onClick={() => onOpen(one)}>
      Open {one.name}
      {all.filter(({ name }) => name === one.name).length > 1 && `, ${one.title}`}
      {ICON}
    </Button>
  ));
}

/** What the page is about, a menu to go to another one, and the way back. */
export function About({
  numbers,
  isCovered = false,
  onBack,
}: {
  numbers: Numbers;
  /** A widget lies over the page, and has a way back of its own. */
  isCovered?: boolean;
  onBack: () => void;
}) {
  const subject = useSyncExternalStore(numbers.subscribe, numbers.getSubject);
  const steps = useSyncExternalStore(numbers.subscribe, () => numbers.stepsIn);
  const back = useRef<HTMLButtonElement>(null);
  const latest = useRef(onBack);
  latest.current = onBack;
  useEffect(() => {
    if (steps) back.current?.focus({ preventScroll: true });
  }, [steps]);
  useEffect(() => {
    if (!steps || isCovered) return;
    // What has a use for Escape takes it first: a menu, a widget that is selected, or the last pick in a table.
    const keys = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || typesIn(e.target)) return;
      const at = document.activeElement;
      if (at && at !== document.body && !at.closest('.db-main')) return;
      e.preventDefault();
      latest.current();
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, [steps, isCovered]);
  if (!subject && !steps) return null;
  return (
    <div className="db-about">
      {steps > 0 && !isCovered && (
        <Button ref={back} variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          Back
        </Button>
      )}
      {subject && (
        <OneOf
          name={subject.name}
          picked={subject.thing}
          choices={numbers.things}
          onPick={(value) => numbers.turnTo(value)}
        />
      )}
    </div>
  );
}
