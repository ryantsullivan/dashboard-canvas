// What opens from a filter: a panel with controls. The shared design system has menus, which close at the first
// choice, and nothing yet that stays open for several. This is meant to move there.
import { useState, type ReactNode, type SyntheticEvent } from 'react';
import { Popover } from 'radix-ui';
import { Tooltip } from '@canvas/design';
import { ChevronDown } from '@canvas/design/icons';

/** The board around a widget hears what happens in its panel too, though that is elsewhere on the page. */
const keep = (e: SyntheticEvent) => e.stopPropagation();

export function Popup({
  name,
  says,
  more,
  isOn = false,
  sign,
  children,
}: {
  name: string;
  /** What is picked now, in words. */
  says?: string;
  /** More about it, where there is room. */
  more?: string;
  /** Something is picked. */
  isOn?: boolean;
  /** A small button with this sign, in the place of the name and what is picked. */
  sign?: ReactNode;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      {sign ? (
        <Tooltip content={name}>
          <Popover.Trigger className="dc-icon-button dc-icon-button-sm" aria-label={name}>
            {sign}
          </Popover.Trigger>
        </Tooltip>
      ) : (
        <Popover.Trigger className="dc-field db-picker" data-on={isOn || undefined}>
          <span>{name}</span>
          <b>{says}</b>
          {more && <span className="db-more">{more}</span>}
          <ChevronDown size={14} aria-hidden="true" />
        </Popover.Trigger>
      )}
      <Popover.Portal>
        <div
          onPointerDown={keep}
          onClick={keep}
          onDoubleClick={keep}
          onContextMenu={keep}
          onKeyDown={keep}
          onFocus={keep}
        >
          {/* A press outside closes the panel and does nothing else. Radix does not hear it, as it is kept here. */}
          <div className="db-behind" onPointerDown={() => setOpen(false)} />
          <Popover.Content
            className="dc-menu db-popup"
            aria-label={name}
            align="start"
            sideOffset={4}
            collisionPadding={8}
          >
            {children(() => setOpen(false))}
          </Popover.Content>
        </div>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Up and Down go along what can be pressed or ticked in a list, and Home and End to its ends. */
export function alongList(e: React.KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[e.key];
  if (step === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
  const isTyped = e.target instanceof HTMLInputElement && e.target.type === 'search';
  if (isTyped && !Number.isFinite(step)) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('input, button')];
  const at = all.indexOf(e.target as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  all[Math.max(0, Math.min(all.length - 1, at + step))]?.focus();
}
