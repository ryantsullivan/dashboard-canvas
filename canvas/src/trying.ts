// The page as a suggestion would arrange it, before anybody accepts it.
import type { Boarding, Place } from '@dashboard-canvas/board';
import type { Shown } from './widgets';

/** The board with other places. Nothing can be changed there, and a press on it goes back to how things are. */
export const asTried = (
  board: Boarding<Shown>,
  places: ReadonlyMap<string, Place>,
  onLeave: () => void,
): Boarding<Shown> => ({
  ...board,
  widgets: board.widgets.map((widget) => {
    const place = places.get(widget.id);
    return { ...widget, ...(place && { place }), locked: true };
  }),
  selected: new Set(),
  select: onLeave,
  place: () => {},
  nudge: () => {},
  command: (id) => ({ ...board.command(id), enabled: false }),
});
