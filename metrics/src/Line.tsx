// What the panels of a metric and of a worked out field share: the name at the top, the line, and where the keys are.
import { useEffect, useRef, useState, type FocusEvent, type RefObject } from 'react';
import { browserMenu } from '@canvas/design';

/** Every line of the engine's words that can be shown beside something. */
export const says = (problem: unknown) =>
  problem instanceof Error ? problem.message : 'This was not changed.';

const PRESSED = '.dm-formula :is(.dm-chip, .dm-add, .dc-icon-button)';

/** What was pressed can be gone after a change. The keys then go to what stands in its place. */
export function useKeptKeys(
  panel: RefObject<HTMLElement | null>,
): [heard: (e: FocusEvent) => void, keep: () => void] {
  const spot = useRef(-1);
  const chips = () => [...(panel.current?.querySelectorAll<HTMLElement>(PRESSED) ?? [])];
  return [
    (e) => {
      const at = chips().indexOf(e.target as HTMLElement);
      if (at >= 0) spot.current = at;
    },
    () =>
      setTimeout(() => {
        if (document.activeElement !== document.body) return;
        const all = chips();
        all[Math.min(Math.max(spot.current, 0), all.length - 1)]?.focus();
      }),
  ];
}

/** A small field that takes its words with Enter or when it is left, and leaves them with Escape. */
export function Named({
  now,
  label,
  editable,
  isFresh,
  onName,
}: {
  now: string;
  /** What it is, for a screen reader. */
  label: string;
  editable: boolean;
  /** It begins with its name chosen, so that typing gives it another. */
  isFresh: boolean;
  onName: (label: string) => void;
}) {
  const [typed, setTyped] = useState(now);
  const [seen, setSeen] = useState(now);
  if (seen !== now) {
    setSeen(now);
    setTyped(now);
  }
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!isFresh) return;
    // The panel that it was made in gives the keys back first.
    const wait = setTimeout(() => field.current?.select());
    return () => clearTimeout(wait);
  }, [isFresh]);
  const take = () => {
    const words = typed.trim();
    if (words && words !== now) onName(words);
    else setTyped(now);
  };
  return (
    <input
      ref={field}
      className="dc-title-field dm-name"
      aria-label={label}
      value={typed}
      readOnly={!editable}
      maxLength={200}
      {...browserMenu}
      onChange={(e) => setTyped(e.target.value)}
      onBlur={take}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') take();
        else if (e.key === 'Escape') {
          e.stopPropagation();
          setTyped(now);
        }
      }}
    />
  );
}

/** What the menus say, as one line. It grows with its words. */
export function Line({
  label,
  text,
  editable,
  isWrong,
  onType,
  onLeave,
  onEscape,
}: {
  label: string;
  text: string;
  editable: boolean;
  isWrong: boolean;
  onType: (words: string) => void;
  onLeave: () => void;
  onEscape: () => void;
}) {
  return (
    <textarea
      className="dc-field dm-text"
      aria-label={label}
      aria-invalid={isWrong || undefined}
      rows={1}
      spellCheck={false}
      value={text}
      readOnly={!editable}
      {...browserMenu}
      onChange={(e) => onType(e.target.value.replace(/[\r\n]+/g, ' '))}
      onBlur={onLeave}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          onLeave();
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          onEscape();
        }
      }}
    />
  );
}
