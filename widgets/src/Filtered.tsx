// What the page is filtered by, at its top. With nothing picked it takes no room.
import type { ReactNode } from 'react';
import { Button } from '@canvas/design';
import { X } from '@canvas/design/icons';

export interface Narrowed {
  id: string;
  /** What it filters: Region. */
  name: string;
  /** What is picked, in words: North. */
  says: string;
}

export function Filtered({
  filters,
  onClear,
  onClearAll,
  children,
}: {
  filters: Narrowed[];
  onClear: (id: string) => void;
  onClearAll: () => void;
  /** What else can be done with it, at the end. */
  children?: ReactNode;
}) {
  if (!filters.length && !children) return null;
  return (
    <div className="db-filtered" role="group" aria-label="Filters that are on">
      {filters.map(({ id, name, says }) => (
        <button
          key={id}
          type="button"
          className="db-held"
          aria-label={`Clear ${name}: ${says}`}
          onClick={() => onClear(id)}
        >
          <span>{name}</span> <b>{says}</b>
          <X size={12} aria-hidden="true" />
        </button>
      ))}
      {filters.length > 1 && (
        <Button variant="ghost" size="sm" onClick={onClearAll}>
          Clear all
        </Button>
      )}
      {children}
    </div>
  );
}
