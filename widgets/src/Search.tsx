// A filter to type in: only what has these letters in its name.
import { X } from '@canvas/design/icons';
import { IconButton } from '@canvas/design';

export function SearchFilter({
  name,
  typed,
  onType,
}: {
  /** The name of its field. */
  name: string;
  typed: string;
  /** With every letter. `containsFilter` makes a filter of it. */
  onType: (typed: string) => void;
}) {
  return (
    <div className="db-filter">
      <div className="db-search">
        <input
          type="search"
          className="dc-field"
          aria-label={`Search ${name}`}
          placeholder={`Search ${name}`}
          data-on={!!typed.trim() || undefined}
          value={typed}
          onChange={(e) => onType(e.target.value)}
        />
        {typed && (
          <IconButton size="sm" label="Clear" onClick={() => onType('')}>
            <X size={14} />
          </IconButton>
        )}
      </div>
    </div>
  );
}
